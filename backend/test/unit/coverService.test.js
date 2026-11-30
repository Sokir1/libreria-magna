// ============================================================
// test/unit/coverService.test.js
// Portadas locales contra un pool falso y un directorio temporal:
// magic bytes, límites, propiedad, rutas seguras, lectura y borrado.
// ============================================================
'use strict';

// config/env.js exige SESSION_SECRET al importarse (vía config/db.js).
process.env.SESSION_SECRET = 'secreto-de-pruebas-unitarias-con-mas-de-32-caracteres';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { crearFakePool } = require('../helpers/fakePool');
const db = require('../../config/db');
const coverService = require('../../services/coverService');

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('datos'),
]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]);
const WEBP = (() => {
  const buffer = Buffer.alloc(16);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(8, 4);
  buffer.write('WEBP', 8, 'ascii');
  buffer.write('VP8 ', 12, 'ascii');
  return buffer;
})();

let pool;
// Directorio temporal único (mkdtemp) que contiene a baseDir y a los
// archivos "de fuera" usados por las pruebas de rutas: así ningún nombre
// predecible se crea directamente en os.tmpdir().
let dirTemporal;
let baseDir;

beforeEach(async () => {
  pool = crearFakePool();
  db.setPoolForTests(pool);
  dirTemporal = await fsp.mkdtemp(path.join(os.tmpdir(), 'lm-portadas-'));
  baseDir = path.join(dirTemporal, 'portadas');
  await fsp.mkdir(baseDir);
});

afterEach(async () => {
  db.resetPoolForTests();
  await fsp.rm(dirTemporal, { recursive: true, force: true });
});

// ------------------------------------------------------------
// Detección y validación
// ------------------------------------------------------------
test('detectarTipoImagen reconoce PNG, JPEG y WebP por sus magic bytes', () => {
  assert.equal(coverService.detectarTipoImagen(PNG), 'png');
  assert.equal(coverService.detectarTipoImagen(JPEG), 'jpeg');
  assert.equal(coverService.detectarTipoImagen(WEBP), 'webp');
});

test('detectarTipoImagen rechaza otros formatos y entradas que no son Buffer', () => {
  assert.equal(coverService.detectarTipoImagen(Buffer.from('GIF89a....')), null);
  assert.equal(coverService.detectarTipoImagen(Buffer.from('<svg></svg>')), null);
  assert.equal(coverService.detectarTipoImagen('imagen'), null);
  assert.equal(coverService.detectarTipoImagen(null), null);
});

test('validarPortada devuelve el MIME y la extensión canónicos', () => {
  assert.deepEqual(coverService.validarPortada(PNG), {
    tipo: 'png',
    mime: 'image/png',
    extension: 'png',
  });
  assert.equal(coverService.validarPortada(JPEG).extension, 'jpg');
  assert.equal(coverService.validarPortada(WEBP).mime, 'image/webp');
});

test('validarPortada distingue cuerpo vacío, tamaño excedido y formato inválido', () => {
  assert.throws(
    () => coverService.validarPortada(Buffer.alloc(0)),
    (error) => error.status === 400 && error.code === 'PORTADA_VACIA'
  );

  assert.throws(
    () => coverService.validarPortada(Buffer.alloc(coverService.TAMANO_MAXIMO + 1)),
    (error) => error.status === 413 && error.code === 'PORTADA_DEMASIADO_GRANDE'
  );

  assert.throws(
    () => coverService.validarPortada(Buffer.from('no es una imagen')),
    (error) => error.status === 415 && error.code === 'PORTADA_FORMATO_INVALIDO'
  );

  assert.throws(
    () => coverService.validarPortada(null),
    (error) => error.status === 400
  );
});

// ------------------------------------------------------------
// Rutas seguras
// ------------------------------------------------------------
test('resolverRutaSegura rechaza salir del directorio de portadas', () => {
  const dentro = coverService.resolverRutaSegura(baseDir, '7', '5.png');
  assert.equal(dentro, path.join(baseDir, '7', '5.png'));

  for (const segmentos of [
    ['..', 'fuera.png'],
    ['7', '..', '..', 'fuera.png'],
    [path.resolve(os.tmpdir(), 'fuera.png')],
  ]) {
    assert.throws(
      () => coverService.resolverRutaSegura(baseDir, ...segmentos),
      (error) => error.code === 'PORTADA_RUTA_INVALIDA',
      `La ruta ${segmentos.join('/')} debía rechazarse`
    );
  }
});

test('rutaDesdeCoverPath solo acepta la forma usuario/libro.ext', () => {
  assert.equal(coverService.rutaDesdeCoverPath('7/5.png', baseDir), path.join(baseDir, '7', '5.png'));

  for (const invalida of [
    '',
    null,
    undefined,
    '../../etc/passwd',
    '7/../5.png',
    '7\\5.png',
    '7/5.exe',
    '7/5.PNG',
  ]) {
    assert.equal(coverService.rutaDesdeCoverPath(invalida, baseDir), null, `No debía aceptar ${invalida}`);
  }
});

// ------------------------------------------------------------
// Guardado
// ------------------------------------------------------------
test('guardarPortada comprueba propiedad, escribe el archivo y actualiza la columna', async () => {
  pool.setNextResult([{ id: 5, user_id: 7 }]);
  pool.setNextResult([{ id: 5 }]);

  const resultado = await coverService.guardarPortada(5, {
    userId: 7,
    buffer: PNG,
    baseDir,
  });

  assert.deepEqual(resultado, {
    bookId: 5,
    ownerId: 7,
    coverPath: '7/5.png',
    mime: 'image/png',
    extension: 'png',
    ruta: path.join(baseDir, '7', '5.png'),
  });
  assert.deepEqual(await fsp.readFile(path.join(baseDir, '7', '5.png')), PNG);

  assert.equal(pool.llamadas.length, 2);
  assert.match(pool.llamadas[0].sql, /WHERE id = \$1 AND \(\$2::boolean OR user_id = \$3::integer\)/);
  assert.deepEqual(pool.llamadas[0].params, [5, false, 7]);
  assert.match(pool.llamadas[1].sql, /SET cover_path = \$1, updated_at = CURRENT_TIMESTAMP/);
  assert.deepEqual(pool.llamadas[1].params, ['7/5.png', 5, false, 7]);
});

test('guardarPortada reemplaza la portada anterior aunque cambie de extensión', async () => {
  pool.setNextResult([{ id: 5, user_id: 7 }]);
  pool.setNextResult([{ id: 5 }]);
  await coverService.guardarPortada(5, { userId: 7, buffer: PNG, baseDir });

  pool.reset();
  pool.setNextResult([{ id: 5, user_id: 7 }]);
  pool.setNextResult([{ id: 5 }]);
  const resultado = await coverService.guardarPortada(5, { userId: 7, buffer: WEBP, baseDir });

  assert.equal(resultado.coverPath, '7/5.webp');
  assert.equal(fs.existsSync(path.join(baseDir, '7', '5.png')), false, 'La PNG anterior debe borrarse');
  assert.equal(fs.existsSync(path.join(baseDir, '7', '5.webp')), true);
});

test('guardarPortada responde 404 para un libro ajeno sin escribir en disco', async () => {
  pool.setNextResult([]);

  await assert.rejects(
    () => coverService.guardarPortada(5, { userId: 99, buffer: PNG, baseDir }),
    (error) => error.status === 404 && error.code === 'PORTADA_LIBRO_AJENO'
  );
  assert.deepEqual(pool.llamadas[0].params, [5, false, 99]);
  assert.equal(fs.existsSync(path.join(baseDir, '99')), false);
});

test('guardarPortada valida la imagen antes de consultar la base', async () => {
  await assert.rejects(
    () => coverService.guardarPortada(5, { userId: 7, buffer: Buffer.from('gif'), baseDir }),
    (error) => error.status === 415
  );
  assert.equal(pool.llamadas.length, 0);
});

test('guardarPortada permite a un admin y usa el dueño real en la ruta', async () => {
  pool.setNextResult([{ id: 5, user_id: 7 }]);
  pool.setNextResult([{ id: 5 }]);

  const resultado = await coverService.guardarPortada(5, {
    userId: 1,
    isAdmin: true,
    buffer: JPEG,
    baseDir,
  });

  assert.equal(resultado.ownerId, 7);
  assert.equal(resultado.coverPath, '7/5.jpg');
  assert.deepEqual(pool.llamadas[0].params, [5, true, 1]);
  assert.deepEqual(pool.llamadas[1].params, ['7/5.jpg', 5, true, 1]);
});

// ------------------------------------------------------------
// Lectura
// ------------------------------------------------------------
test('obtenerPortada devuelve bytes, MIME y ETag del libro propio', async () => {
  pool.setNextResult([{ id: 5, user_id: 7 }]);
  pool.setNextResult([{ id: 5 }]);
  await coverService.guardarPortada(5, { userId: 7, buffer: JPEG, baseDir });

  pool.reset();
  pool.setNextResult([{ cover_path: '7/5.jpg' }]);
  const portada = await coverService.obtenerPortada(5, { userId: 7, baseDir });

  assert.deepEqual(portada.buffer, JPEG);
  assert.equal(portada.mime, 'image/jpeg');
  assert.equal(portada.extension, 'jpg');
  assert.match(portada.etag, /^W\/"[0-9a-f]+-[0-9a-f]+"$/);
  assert.deepEqual(pool.llamadas[0].params, [5, false, 7]);
});

test('obtenerPortada devuelve null para libro ajeno, sin portada o archivo faltante', async () => {
  pool.setNextResult([]);
  assert.equal(await coverService.obtenerPortada(5, { userId: 99, baseDir }), null);

  pool.reset();
  pool.setNextResult([{ cover_path: '' }]);
  assert.equal(await coverService.obtenerPortada(5, { userId: 7, baseDir }), null);

  pool.reset();
  pool.setNextResult([{ cover_path: '7/5.png' }]); // la fila existe pero el archivo no
  assert.equal(await coverService.obtenerPortada(5, { userId: 7, baseDir }), null);
});

test('obtenerPortada ignora una ruta corrupta sin leer fuera del directorio', async () => {
  // El archivo vive en el directorio único padre, un nivel por encima de
  // baseDir: si la validación fallara, se leería su contenido.
  const secreto = path.join(dirTemporal, 'secreto.txt');
  await fsp.writeFile(secreto, 'no debe leerse');

  pool.setNextResult([{ cover_path: '../secreto.txt' }]);
  assert.equal(await coverService.obtenerPortada(5, { userId: 7, baseDir }), null);
});

// ------------------------------------------------------------
// Borrado
// ------------------------------------------------------------
test('eliminarPortada limpia la columna y borra el archivo', async () => {
  pool.setNextResult([{ id: 5, user_id: 7 }]);
  pool.setNextResult([{ id: 5 }]);
  await coverService.guardarPortada(5, { userId: 7, buffer: PNG, baseDir });

  pool.reset();
  pool.setNextResult([{ cover_path: '7/5.png' }]);
  pool.setNextResult([{ id: 5 }]);
  const resultado = await coverService.eliminarPortada(5, { userId: 7, baseDir });

  assert.deepEqual(resultado, { id: 5, teniaPortada: true });
  assert.equal(fs.existsSync(path.join(baseDir, '7', '5.png')), false);
  assert.match(pool.llamadas[1].sql, /SET cover_path = '', updated_at = CURRENT_TIMESTAMP/);
  assert.deepEqual(pool.llamadas[1].params, [5, false, 7]);
});

test('eliminarPortada devuelve null para libro ajeno y es idempotente sin portada', async () => {
  pool.setNextResult([]);
  assert.equal(await coverService.eliminarPortada(5, { userId: 99, baseDir }), null);

  pool.reset();
  pool.setNextResult([{ cover_path: '' }]);
  pool.setNextResult([{ id: 5 }]);
  assert.deepEqual(await coverService.eliminarPortada(5, { userId: 7, baseDir }), {
    id: 5,
    teniaPortada: false,
  });
});

test('borrarArchivoPortada ignora archivos inexistentes y rutas inválidas', async () => {
  const archivo = path.join(baseDir, '7', '5.png');
  await fsp.mkdir(path.dirname(archivo), { recursive: true });
  await fsp.writeFile(archivo, PNG);

  assert.equal(await coverService.borrarArchivoPortada('7/5.png', baseDir), true);
  assert.equal(await coverService.borrarArchivoPortada('7/5.png', baseDir), false);
  assert.equal(await coverService.borrarArchivoPortada('../../fuera.png', baseDir), false);
});
