// ============================================================
// services/coverService.js
// Portadas locales: validación por magic bytes, almacenamiento
// fuera de frontend/ y acceso restringido al dueño del libro.
//
// El tipo real se decide por el contenido, nunca por la extensión
// ni por el Content-Type que declara el cliente. La ruta en disco
// se arma solo con identificadores numéricos y una extensión de la
// lista blanca, y se verifica que quede dentro del directorio de
// datos antes de escribir o leer (defensa contra path traversal).
// ============================================================
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { getPool } = require('../config/db');
const { config } = require('../config/env');

// Límite de subida. Express.raw usa el mismo valor en la ruta.
const TAMANO_MAXIMO = 2 * 1024 * 1024;

// Firmas soportadas. La extensión se normaliza a minúsculas y JPEG usa
// .jpg para conservar el nombre más habitual.
const TIPOS = Object.freeze({
  png: Object.freeze({ mime: 'image/png', extension: 'png' }),
  jpeg: Object.freeze({ mime: 'image/jpeg', extension: 'jpg' }),
  webp: Object.freeze({ mime: 'image/webp', extension: 'webp' }),
});

const extensionesValidas = new Set(Object.values(TIPOS).map((tipo) => tipo.extension));

// Ruta relativa guardada en books.cover_path: "<userId>/<bookId>.<ext>".
const PATRON_COVER_PATH = /^\d+\/\d+\.[a-z]+$/;

const FIRMA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const FIRMA_JPEG = Buffer.from([0xff, 0xd8, 0xff]);
const FIRMA_RIFF = Buffer.from('RIFF', 'ascii');
const FIRMA_WEBP = Buffer.from('WEBP', 'ascii');

/** Error de dominio con el estado HTTP que debe devolver el controlador. */
class ErrorPortada extends Error {
  constructor(mensaje, { status = 400, code = 'PORTADA_INVALIDA' } = {}) {
    super(mensaje);
    this.name = 'ErrorPortada';
    this.status = status;
    this.code = code;
  }
}

/**
 * Detecta el formato por los magic bytes. Devuelve `png`, `jpeg`, `webp`
 * o null. No intenta decodificar la imagen: solo verifica que la firma
 * corresponda para impedir que se sirva contenido arbitrario como imagen.
 */
function detectarTipoImagen(buffer) {
  if (!Buffer.isBuffer(buffer)) return null;

  if (buffer.length >= FIRMA_PNG.length && buffer.subarray(0, FIRMA_PNG.length).equals(FIRMA_PNG)) {
    return 'png';
  }

  if (buffer.length >= FIRMA_JPEG.length && buffer.subarray(0, FIRMA_JPEG.length).equals(FIRMA_JPEG)) {
    return 'jpeg';
  }

  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).equals(FIRMA_RIFF) &&
    buffer.subarray(8, 12).equals(FIRMA_WEBP)
  ) {
    return 'webp';
  }

  return null;
}

/**
 * Valida el buffer completo de una portada y devuelve `{ tipo, mime,
 * extension }`. Lanza ErrorPortada con 400 (vacía), 413 (tamaño) o 415
 * (formato) para que el controlador responda sin ambigüedades.
 */
function validarPortada(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new ErrorPortada('Enviá la imagen de portada en el cuerpo de la solicitud', {
      status: 400,
      code: 'PORTADA_VACIA',
    });
  }

  if (buffer.length > TAMANO_MAXIMO) {
    throw new ErrorPortada('La portada no puede superar los 2 MB', {
      status: 413,
      code: 'PORTADA_DEMASIADO_GRANDE',
    });
  }

  const tipo = detectarTipoImagen(buffer);
  if (!tipo) {
    throw new ErrorPortada('La portada debe ser una imagen PNG, JPEG o WebP válida', {
      status: 415,
      code: 'PORTADA_FORMATO_INVALIDO',
    });
  }

  return { tipo, ...TIPOS[tipo] };
}

/** Identificador numérico positivo y seguro para usar como segmento de ruta. */
function normalizarId(valor, nombre = 'identificador') {
  const numero = Number(valor);
  if (!Number.isSafeInteger(numero) || numero <= 0) {
    throw new ErrorPortada(`El ${nombre} no es válido`, {
      status: 400,
      code: 'PORTADA_ID_INVALIDO',
    });
  }
  return numero;
}

/**
 * Resuelve una ruta dentro de `baseDir` y comprueba que el resultado
 * siga estando dentro. Cualquier intento de salir (../, ruta absoluta
 * o raíz) se rechaza con un error interno: no es una entrada válida.
 */
function resolverRutaSegura(baseDir, ...segmentos) {
  const raiz = path.resolve(baseDir);
  const destino = path.resolve(raiz, ...segmentos);
  const relativa = path.relative(raiz, destino);

  if (relativa === '' || relativa.startsWith('..') || path.isAbsolute(relativa)) {
    throw new ErrorPortada('La ruta de la portada no es válida', {
      status: 500,
      code: 'PORTADA_RUTA_INVALIDA',
    });
  }

  return destino;
}

/**
 * Traduce el valor guardado en books.cover_path a una ruta absoluta.
 * Un valor corrupto o manipulado devuelve null: nunca se concatena
 * directo al directorio de datos.
 */
function rutaDesdeCoverPath(coverPath, baseDir = config.coversDir) {
  if (typeof coverPath !== 'string' || !PATRON_COVER_PATH.test(coverPath)) return null;

  const [userId, archivo] = coverPath.split('/');
  const extension = archivo.split('.').pop();
  if (!extensionesValidas.has(extension)) return null;

  return resolverRutaSegura(baseDir, userId, archivo);
}

/** Borra las versiones con otra extensión una vez confirmado el reemplazo. */
async function borrarVersionesAnteriores(directorio, libroId, extensionConservada) {
  let archivos;
  try {
    archivos = await fs.readdir(directorio);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }

  const prefijo = `${libroId}.`;
  const candidatos = archivos.filter((archivo) => {
    if (!archivo.startsWith(prefijo)) return false;
    const extension = archivo.slice(prefijo.length);
    return extensionesValidas.has(extension) && extension !== extensionConservada;
  });

  await Promise.all(
    candidatos.map((archivo) =>
      fs.unlink(path.join(directorio, archivo)).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      })
    )
  );
}

/**
 * Guarda (o reemplaza) la portada de un libro. Comprueba la propiedad
 * en el mismo SELECT que obtiene el dueño y repite la condición en el
 * UPDATE, así un libro ajeno responde 404 sin escribir en disco.
 */
async function guardarPortada(bookId, { userId, isAdmin = false, buffer, baseDir = config.coversDir } = {}) {
  const libroId = normalizarId(bookId, 'libro');
  const imagen = validarPortada(buffer);

  const resultado = await getPool().query(
    `SELECT id, user_id
       FROM books
      WHERE id = $1 AND ($2::boolean OR user_id = $3::integer)`,
    [libroId, Boolean(isAdmin), userId]
  );

  const libro = resultado.rows[0];
  if (!libro) {
    throw new ErrorPortada('Libro no encontrado', { status: 404, code: 'PORTADA_LIBRO_AJENO' });
  }

  const propietarioId = normalizarId(libro.user_id, 'usuario');
  const relativa = `${propietarioId}/${libroId}.${imagen.extension}`;
  const destino = resolverRutaSegura(baseDir, String(propietarioId), `${libroId}.${imagen.extension}`);
  const directorio = path.dirname(destino);

  await fs.mkdir(directorio, { recursive: true, mode: 0o700 });

  // Escritura atómica: el archivo final nunca queda a medio escribir. Si ya
  // existía una portada con la misma extensión, se aparta a un respaldo
  // temporal antes de mover la nueva para poder restaurarla si la base falla.
  const sufijo = crypto.randomBytes(6).toString('hex');
  const temporal = `${destino}.${sufijo}.tmp`;
  const respaldo = `${destino}.${sufijo}.bak`;
  let tieneRespaldo = false;
  try {
    await fs.writeFile(temporal, buffer, { mode: 0o600 });
    try {
      await fs.rename(destino, respaldo);
      tieneRespaldo = true;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await fs.rename(temporal, destino);
  } catch (error) {
    await fs.unlink(temporal).catch(() => {});
    if (tieneRespaldo) {
      await fs.rename(respaldo, destino).catch(() => {});
    }
    throw error;
  }

  let actualizado;
  try {
    actualizado = await getPool().query(
      `UPDATE books
          SET cover_path = $1, updated_at = CURRENT_TIMESTAMP
        WHERE id = $2 AND ($3::boolean OR user_id = $4::integer)
        RETURNING id`,
      [relativa, libroId, Boolean(isAdmin), userId]
    );
  } catch (error) {
    // Si la base falla, restauramos la portada previa o quitamos el huérfano.
    if (tieneRespaldo) {
      await fs.rename(respaldo, destino).catch(() => {});
    } else {
      await fs.unlink(destino).catch(() => {});
    }
    throw error;
  }

  if (actualizado.rows.length === 0) {
    // El libro se eliminó entre el SELECT y el UPDATE: no dejamos el archivo.
    if (tieneRespaldo) {
      await fs.rename(respaldo, destino).catch(() => {});
    } else {
      await fs.unlink(destino).catch(() => {});
    }
    throw new ErrorPortada('Libro no encontrado', { status: 404, code: 'PORTADA_LIBRO_AJENO' });
  }

  if (tieneRespaldo) {
    await fs.unlink(respaldo).catch(() => {});
  }

  // La base ya apunta al archivo nuevo: recién ahora se borran las
  // extensiones viejas de esa misma portada.
  await borrarVersionesAnteriores(directorio, libroId, imagen.extension);

  return {
    bookId: libroId,
    ownerId: propietarioId,
    coverPath: relativa,
    mime: imagen.mime,
    extension: imagen.extension,
    ruta: destino,
  };
}

/**
 * Devuelve el archivo de portada si el libro es del usuario (o si es
 * admin). Un libro ajeno, inexistente o sin portada devuelve null y el
 * controlador responde 404 sin revelar cuál de los tres casos es.
 */
async function obtenerPortada(bookId, { userId, isAdmin = false, baseDir = config.coversDir } = {}) {
  const libroId = normalizarId(bookId, 'libro');

  const resultado = await getPool().query(
    `SELECT cover_path
       FROM books
      WHERE id = $1 AND ($2::boolean OR user_id = $3::integer)`,
    [libroId, Boolean(isAdmin), userId]
  );

  const libro = resultado.rows[0];
  if (!libro) return null;

  const ruta = rutaDesdeCoverPath(libro.cover_path, baseDir);
  if (!ruta) return null;

  let buffer;
  let info;
  try {
    [buffer, info] = await Promise.all([fs.readFile(ruta), fs.stat(ruta)]);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }

  const extension = path.extname(ruta).slice(1);
  const tipo = Object.entries(TIPOS).find(([, valor]) => valor.extension === extension);
  if (!tipo) return null;

  return {
    buffer,
    mime: tipo[1].mime,
    extension,
    etag: `W/"${info.size.toString(16)}-${Math.trunc(info.mtimeMs).toString(16)}"`,
  };
}

/** Borra un archivo de portada concreto, sin fallar si ya no existe. */
async function borrarArchivoPortada(coverPath, baseDir = config.coversDir) {
  const ruta = rutaDesdeCoverPath(coverPath, baseDir);
  if (!ruta) return false;

  try {
    await fs.unlink(ruta);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

/**
 * Elimina la portada del libro: limpia la columna y borra el archivo.
 * Es idempotente respecto del archivo; un libro sin portada devuelve
 * `teniaPortada: false` y el controlador responde 204.
 */
async function eliminarPortada(bookId, { userId, isAdmin = false, baseDir = config.coversDir } = {}) {
  const libroId = normalizarId(bookId, 'libro');

  const resultado = await getPool().query(
    `SELECT cover_path
       FROM books
      WHERE id = $1 AND ($2::boolean OR user_id = $3::integer)`,
    [libroId, Boolean(isAdmin), userId]
  );

  const libro = resultado.rows[0];
  if (!libro) return null;

  const actualizado = await getPool().query(
    `UPDATE books
        SET cover_path = '', updated_at = CURRENT_TIMESTAMP
      WHERE id = $1 AND ($2::boolean OR user_id = $3::integer)
      RETURNING id`,
    [libroId, Boolean(isAdmin), userId]
  );

  if (actualizado.rows.length === 0) return null;

  // Si el archivo no existe (por ejemplo, se borró a mano), la operación
  // igual limpia la referencia y responde bien.
  if (libro.cover_path) {
    await borrarArchivoPortada(libro.cover_path, baseDir).catch(() => {});
  }

  return { id: libroId, teniaPortada: Boolean(libro.cover_path) };
}

/** Borra el directorio completo de portadas locales de un usuario dado de baja. */
async function eliminarPortadasDeUsuario(userId, baseDir = config.coversDir) {
  const propietarioId = normalizarId(userId, 'usuario');
  const directorio = resolverRutaSegura(baseDir, String(propietarioId));
  await fs.rm(directorio, { recursive: true, force: true });
}

module.exports = {
  TAMANO_MAXIMO,
  TIPOS,
  ErrorPortada,
  detectarTipoImagen,
  validarPortada,
  normalizarId,
  resolverRutaSegura,
  rutaDesdeCoverPath,
  guardarPortada,
  obtenerPortada,
  eliminarPortada,
  borrarArchivoPortada,
  eliminarPortadasDeUsuario,
};
