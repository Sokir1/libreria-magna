// ============================================================
// schemas/wishlist.js
// Esquemas de la lista de deseos: alta, edición y listado paginado.
// La prioridad va de 1 (más alta) a 5 (más baja).
// ============================================================
const { z } = require('zod');
const { GENEROS, DIRECCIONES, mensajeEnum, ausenteSiVacio, pagina, limite, busqueda } = require('./comunes');

// Columnas de orden aceptadas por GET /api/wishlist. La lista blanca
// evita que `sort` llegue crudo al SQL.
const CAMPOS_ORDEN = Object.freeze(['priority', 'created_at', 'title', 'author', 'price']);

// NUMERIC(10, 2) en PostgreSQL: 8 dígitos enteros y 2 decimales.
const PRECIO_MAXIMO = 99_999_999.99;

/** Campo opcional donde una cadena vacía equivale a no enviarlo y null lo limpia. */
function opcional(esquema) {
  return z.preprocess(ausenteSiVacio, esquema.optional().nullable());
}

const titulo = z
  .string({
    required_error: 'El título es obligatorio',
    invalid_type_error: 'El título debe ser texto',
  })
  .trim()
  .min(1, 'El título es obligatorio')
  .max(300, 'El título no puede superar los 300 caracteres');

const autor = z
  .string({ invalid_type_error: 'El autor debe ser texto' })
  .trim()
  .max(255, 'El autor no puede superar los 255 caracteres');

const notas = z
  .string({ invalid_type_error: 'Las notas deben ser texto' })
  .max(2000, 'Las notas no pueden superar los 2000 caracteres');

// Género opcional: una cadena vacía equivale a no enviarlo. La API lo
// valida contra el mismo catálogo que books (schemas/comunes.js).
const genero = z.preprocess(
  (valor) => (typeof valor === 'string' && valor.trim() === '' ? null : valor),
  z.enum(GENEROS, mensajeEnum('El género', GENEROS)).nullable().optional()
);

const prioridadBase = z.coerce
  .number({ invalid_type_error: 'La prioridad debe ser un número entero' })
  .int('La prioridad debe ser un número entero')
  .min(1, 'La prioridad debe estar entre 1 y 5')
  .max(5, 'La prioridad debe estar entre 1 y 5');

const sinVacio = (valor) => (valor === '' || valor === null || valor === undefined ? undefined : valor);

const prioridad = z.preprocess(sinVacio, prioridadBase.optional());
const prioridadCrear = z.preprocess(sinVacio, prioridadBase.default(3));

// El precio se acepta como número o como texto numérico (el value de un
// input de formulario). Una cadena vacía o null significa "sin precio".
const precio = opcional(
  z.coerce
    .number({ invalid_type_error: 'El precio debe ser un número' })
    .finite('El precio debe ser un número finito')
    .min(0, 'El precio no puede ser negativo')
    .max(PRECIO_MAXIMO, 'El precio es demasiado alto')
);

const libroId = opcional(
  z.coerce
    .number({ invalid_type_error: 'book_id debe ser numérico' })
    .int('book_id debe ser un número entero')
    .positive('book_id debe ser mayor que cero')
);

// `bought_at` marca la compra; null vuelve a dejar el ítem pendiente.
const compradoEn = opcional(z.coerce.date({ invalid_type_error: 'bought_at debe ser una fecha válida' }));

const itemCrear = z.object({
  title: titulo,
  author: autor.default(''),
  genre: genero,
  priority: prioridadCrear,
  price: precio,
  notes: notas.default(''),
  book_id: libroId,
});

const itemActualizar = z
  .object({
    title: titulo.optional(),
    author: autor.optional(),
    genre: genero,
    priority: prioridad,
    price: precio,
    notes: notas.optional(),
    book_id: libroId,
    bought_at: compradoEn,
  })
  .refine((datos) => Object.keys(datos).length > 0, {
    message: 'Enviá al menos un campo para actualizar',
    path: [],
  });

const consultaWishlist = z.object({
  page: pagina,
  limit: limite,
  q: busqueda,
  bought: z.preprocess(
    ausenteSiVacio,
    z
      .enum(['true', 'false'], {
        errorMap: () => ({ message: 'bought debe ser true o false' }),
      })
      .transform((valor) => valor === 'true')
      .optional()
  ),
  sort: z.preprocess(
    ausenteSiVacio,
    z.enum(CAMPOS_ORDEN, mensajeEnum('sort', CAMPOS_ORDEN)).default('priority')
  ),
  order: z.preprocess(ausenteSiVacio, z.enum(DIRECCIONES, mensajeEnum('order', DIRECCIONES)).default('asc')),
});

module.exports = {
  wishlistItemCrear: itemCrear,
  wishlistItemActualizar: itemActualizar,
  consultaWishlist,
  // Alias con nombre propio: schemas/index.js no debe pisar el
  // CAMPOS_ORDEN de libros que consume el resto del proyecto.
  CAMPOS_ORDEN_WISHLIST: CAMPOS_ORDEN,
  PRECIO_MAXIMO,
};
