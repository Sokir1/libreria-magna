// ============================================================
// schemas/comunes.js
// Catálogos y piezas reutilizables de los esquemas de validación.
// Los límites reflejan tanto las reglas de negocio como las
// columnas de backend/database/database.sql.
// ============================================================
const { z } = require('zod');

// Catálogo alineado con los <select> de frontend/pages/create-item.html
// y frontend/pages/edit-item.html.
const GENEROS = Object.freeze([
  'General',
  'Ficción',
  'No ficción',
  'Fantasía',
  'Ciencia ficción',
  'Romance',
  'Terror',
  'Misterio',
  'Historia',
  'Filosofía',
  'Ensayo',
  'Biografía',
  'Ciencia',
  'Tecnología',
  'Autoayuda',
  'Poesía',
  'Cómic',
  'Otro',
]);

const ESTADOS_LECTURA = Object.freeze(['por_leer', 'leyendo', 'leido', 'abandonado']);
const ROLES = Object.freeze(['user', 'admin', 'visitante']);
const CAMPOS_ORDEN = Object.freeze(['updated_at', 'title', 'author', 'rating']);
const DIRECCIONES = Object.freeze(['asc', 'desc']);

// Acepta una URL absoluta http(s) o la cadena vacía (portada opcional).
function esUrlHttp(valor) {
  if (valor === '') return true;
  try {
    const url = new URL(valor);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

// Portada de un libro: además de http(s), acepta una ruta del propio origen
// (por ejemplo /api/books/7/cover). Se rechaza //host y cualquier otro
// esquema; la CSP sigue limitando lo que el navegador puede cargar.
function esUrlPortada(valor) {
  if (typeof valor === 'string' && valor.startsWith('/') && !valor.startsWith('//')) return true;
  return esUrlHttp(valor);
}

// Un parámetro de query vacío (?page=&status=) equivale a no enviarlo.
function ausenteSiVacio(valor) {
  return typeof valor === 'string' && valor.trim() === '' ? undefined : valor;
}

function mensajeEnum(nombre, valores) {
  return {
    errorMap: () => ({ message: `${nombre} debe ser uno de: ${valores.join(', ')}` }),
  };
}

const pagina = z.preprocess(
  ausenteSiVacio,
  z.coerce
    .number({ invalid_type_error: 'page debe ser un número entero' })
    .int('page debe ser un número entero')
    .min(1, 'page debe ser mayor o igual a 1')
    .max(1_000_000, 'page es demasiado grande')
    .default(1)
);

const limite = z.preprocess(
  ausenteSiVacio,
  z.coerce
    .number({ invalid_type_error: 'limit debe ser un número entero' })
    .int('limit debe ser un número entero')
    .min(1, 'limit debe estar entre 1 y 100')
    .max(100, 'limit debe estar entre 1 y 100')
    .default(20)
);

// `q` es el nombre histórico; `search` es el alias que usa el panel de
// administración. Ambos comparten las mismas reglas para no divergir.
function crearBusqueda(nombre = 'q') {
  return z.preprocess(
    ausenteSiVacio,
    z
      .string({ invalid_type_error: `${nombre} debe ser texto` })
      .trim()
      .max(100, `${nombre} no puede superar los 100 caracteres`)
      .optional()
  );
}

const busqueda = crearBusqueda('q');
const busquedaSearch = crearBusqueda('search');

const idParams = z.object({
  id: z.coerce
    .number({
      required_error: 'El id es obligatorio',
      invalid_type_error: 'El id debe ser numérico',
    })
    .int('El id debe ser un número entero')
    .positive('El id debe ser mayor que cero'),
});

module.exports = {
  GENEROS,
  ESTADOS_LECTURA,
  ROLES,
  CAMPOS_ORDEN,
  DIRECCIONES,
  esUrlHttp,
  esUrlPortada,
  ausenteSiVacio,
  mensajeEnum,
  pagina,
  limite,
  busqueda,
  busquedaSearch,
  idParams,
};
