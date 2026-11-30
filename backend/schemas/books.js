// ============================================================
// schemas/books.js
// Esquemas del CRUD de libros y del listado paginado.
// ============================================================
const { z } = require('zod');
const {
  GENEROS,
  ESTADOS_LECTURA,
  CAMPOS_ORDEN,
  DIRECCIONES,
  esUrlPortada,
  mensajeEnum,
  ausenteSiVacio,
  pagina,
  limite,
  busqueda,
  busquedaSearch,
} = require('./comunes');

const MAX_LIBROS_IMPORTACION = 100;
const FORMATOS_EXPORTACION = Object.freeze(['json', 'csv']);
const ALCANCES_LISTADO = Object.freeze(['mine', 'all']);

const titulo = z
  .string({
    required_error: 'El título es obligatorio',
    invalid_type_error: 'El título debe ser texto',
  })
  .trim()
  .min(1, 'El título es obligatorio')
  .max(300, 'El título no puede superar los 300 caracteres');

const autor = z
  .string({
    required_error: 'El autor es obligatorio',
    invalid_type_error: 'El autor debe ser texto',
  })
  .trim()
  .min(1, 'El autor es obligatorio')
  .max(200, 'El autor no puede superar los 200 caracteres');

const genero = z.enum(GENEROS, mensajeEnum('El género', GENEROS));
const estado = z.enum(ESTADOS_LECTURA, mensajeEnum('El estado', ESTADOS_LECTURA));

const calificacion = z.preprocess(
  (valor) => (valor === '' || valor === null ? undefined : valor),
  z.coerce
    .number({
      required_error: 'La calificación es obligatoria',
      invalid_type_error: 'La calificación debe ser un número entero',
    })
    .int('La calificación debe ser un número entero')
    .min(0, 'La calificación debe estar entre 0 y 5')
    .max(5, 'La calificación debe estar entre 0 y 5')
);

const notas = z
  .string({ invalid_type_error: 'Las notas deben ser texto' })
  .max(2000, 'Las notas no pueden superar los 2000 caracteres');

const portada = z
  .string({ invalid_type_error: 'La portada debe ser una URL o una ruta de texto' })
  .trim()
  .max(500, 'La portada no puede superar los 500 caracteres')
  .refine(
    esUrlPortada,
    'La portada debe ser una URL http(s), una ruta local que empiece con / o quedar vacía'
  );

// ------------------------------------------------------------
// Progreso de lectura
// ------------------------------------------------------------
// `pages_total` es opcional; al limpiarlo se envía null. `pages_read`
// siempre es un entero >= 0 y vale 0 por defecto. Las fechas viajan
// como DATE de PostgreSQL en formato AAAA-MM-DD (sin hora ni zona).
const FORMATO_FECHA = /^\d{4}-\d{2}-\d{2}$/;

function esFechaCalendario(valor) {
  if (typeof valor !== 'string' || !FORMATO_FECHA.test(valor)) return false;
  const fecha = new Date(`${valor}T00:00:00.000Z`);
  return !Number.isNaN(fecha.getTime()) && fecha.toISOString().slice(0, 10) === valor;
}

const paginasTotales = z.preprocess(
  (valor) => (valor === '' ? null : valor),
  z.coerce
    .number({ invalid_type_error: 'Las páginas totales deben ser un número entero' })
    .int('Las páginas totales deben ser un número entero')
    .positive('Las páginas totales deben ser mayores que cero')
    .nullable()
    .optional()
);

const paginasLeidas = z.preprocess(
  (valor) => (valor === '' || valor === null ? undefined : valor),
  z.coerce
    .number({ invalid_type_error: 'Las páginas leídas deben ser un número entero' })
    .int('Las páginas leídas deben ser un número entero')
    .min(0, 'Las páginas leídas no pueden ser negativas')
    .default(0)
);

function fechaLectura(nombre) {
  return z.preprocess(
    (valor) => (valor === '' ? null : valor),
    z
      .string({ invalid_type_error: `${nombre} debe ser una fecha AAAA-MM-DD` })
      .refine(esFechaCalendario, `${nombre} debe ser una fecha válida con formato AAAA-MM-DD`)
      .nullable()
      .optional()
  );
}

const inicioLectura = fechaLectura('La fecha de inicio');
const finLectura = fechaLectura('La fecha de fin');

const MENSAJE_PAGINAS_PROGRESO = 'Las páginas leídas no pueden superar las páginas totales';
const MENSAJE_FECHAS_ORDEN = 'La fecha de fin no puede ser anterior a la fecha de inicio';
const MENSAJE_FIN_SIN_INICIO = 'La fecha de fin requiere una fecha de inicio';

/** Reglas compartidas: rango de páginas y orden cronológico de las fechas. */
function validarProgreso(datos, ctx) {
  const { pages_total, pages_read, started_at, finished_at } = datos;

  if (
    pages_total !== null &&
    pages_total !== undefined &&
    pages_read !== null &&
    pages_read !== undefined &&
    pages_read > pages_total
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['pages_read'],
      message: MENSAJE_PAGINAS_PROGRESO,
    });
  }

  if (started_at && finished_at && finished_at < started_at) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['finished_at'],
      message: MENSAJE_FECHAS_ORDEN,
    });
  }
}

/** En el alta, una fecha de fin sin inicio es siempre inválida. */
function validarProgresoCreacion(datos, ctx) {
  validarProgreso(datos, ctx);

  if (datos.finished_at && (datos.started_at === undefined || datos.started_at === null)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['finished_at'],
      message: MENSAJE_FIN_SIN_INICIO,
    });
  }
}

/**
 * En una actualización parcial solo se comparan los campos enviados. Si
 * se limpia `started_at` junto con una fecha de fin, se rechaza acá; si
 * el inicio vive en la fila, la restricción de PostgreSQL es la última
 * defensa y el controlador traduce la violación a 400.
 */
function validarProgresoActualizacion(datos, ctx) {
  validarProgreso(datos, ctx);

  if (
    Object.prototype.hasOwnProperty.call(datos, 'started_at') &&
    datos.started_at === null &&
    datos.finished_at
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['finished_at'],
      message: MENSAJE_FIN_SIN_INICIO,
    });
  }
}

const camposLibro = {
  title: titulo,
  author: autor,
  genre: genero,
  status: estado,
  rating: calificacion,
  notes: notas,
  cover_url: portada,
  pages_total: paginasTotales,
  pages_read: paginasLeidas,
  started_at: inicioLectura,
  finished_at: finLectura,
};

const libroCrear = z
  .object({
    ...camposLibro,
    genre: genero.default('General'),
    status: estado.default('por_leer'),
    rating: calificacion.default(0),
    notes: notas.default(''),
    cover_url: portada.default(''),
  })
  .superRefine(validarProgresoCreacion);

const libroActualizar = z
  .object(camposLibro)
  .partial()
  .refine((datos) => Object.keys(datos).length > 0, {
    message: 'Enviá al menos un campo para actualizar',
    path: [],
  })
  .superRefine(validarProgresoActualizacion);

const consultaListado = z.object({
  page: pagina,
  limit: limite,
  // `q` es el nombre histórico; el panel usa `search`. El controlador
  // resuelve uno u otro sin que se dupliquen reglas de validación.
  q: busqueda,
  search: busquedaSearch,
  status: z.preprocess(ausenteSiVacio, estado.optional()),
  sort: z.preprocess(
    ausenteSiVacio,
    z.enum(CAMPOS_ORDEN, mensajeEnum('sort', CAMPOS_ORDEN)).default('updated_at')
  ),
  order: z.preprocess(ausenteSiVacio, z.enum(DIRECCIONES, mensajeEnum('order', DIRECCIONES)).default('desc')),
  // Alcance del listado. Un usuario común siempre ve sus propios libros;
  // `all` solo lo honra el controlador cuando la sesión es de admin.
  scope: z.preprocess(
    ausenteSiVacio,
    z.enum(ALCANCES_LISTADO, mensajeEnum('scope', ALCANCES_LISTADO)).default('mine')
  ),
  // Parámetro legado. Ya no desactiva la paginación: se conserva durante
  // la transición como alias de scope=all y el controlador avisa de su
  // desuso con la cabecera Warning.
  all: z.preprocess(
    ausenteSiVacio,
    z
      .enum(['true', 'false'], { errorMap: () => ({ message: 'all debe ser true o false' }) })
      .transform((valor) => valor === 'true')
      .optional()
  ),
});

// GET /api/books/export?format=json|csv
const consultaExportacion = z.object({
  format: z.preprocess(
    ausenteSiVacio,
    z.enum(FORMATOS_EXPORTACION, mensajeEnum('format', FORMATOS_EXPORTACION)).default('json')
  ),
});

// POST /api/books/import: arreglo de libros ya validados con las mismas
// reglas que el alta individual. El tope evita transacciones enormes.
const importacionLibros = z
  .array(libroCrear, {
    invalid_type_error: 'El cuerpo debe ser un arreglo de libros',
    required_error: 'El cuerpo debe ser un arreglo de libros',
  })
  .max(MAX_LIBROS_IMPORTACION, `No se pueden importar más de ${MAX_LIBROS_IMPORTACION} libros por solicitud`);

module.exports = {
  libroCrear,
  libroActualizar,
  consultaListado,
  consultaExportacion,
  importacionLibros,
  MAX_LIBROS_IMPORTACION,
  FORMATOS_EXPORTACION,
  ALCANCES_LISTADO,
  // Alias histórico: /api/books/search usa la misma consulta paginada.
  consultaBusqueda: consultaListado,
};
