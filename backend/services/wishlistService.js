// ============================================================
// services/wishlistService.js
// Lógica de negocio de la lista de deseos. Todo el SQL usa
// parámetros ($n); solo las columnas de orden salen de una lista
// blanca, nunca de la entrada del cliente.
//
// La propiedad se resuelve en el mismo WHERE del SELECT/UPDATE/
// DELETE: un ítem de otro usuario no se distingue de uno que no
// existe (el controlador responde 404 en ambos casos).
// ============================================================
const { getPool } = require('../config/db');
const { patronContiene, normalizarPaginacion } = require('./sql');

const ESCAPE_LIKE = "ESCAPE '\\'";

// Lista blanca de columnas de orden. La clave es el valor aceptado
// por la API y el valor es el identificador SQL permitido.
const COLUMNAS_ORDEN = Object.freeze({
  priority: 'w.priority',
  created_at: 'w.created_at',
  title: 'w.title',
  author: 'w.author',
  price: 'w.price',
});

// Campos que un PUT puede modificar. `user_id` y `created_at` quedan
// fuera a propósito: el dueño sale de la sesión y la fecha es inmutable.
const CAMPOS_EDITABLES = Object.freeze([
  'title',
  'author',
  'genre',
  'priority',
  'price',
  'notes',
  'book_id',
  'bought_at',
]);

const INSERT_WISHLIST_SQL = `INSERT INTO wishlist_items
       (title, author, genre, priority, price, notes, book_id, user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`;

/** pg entrega NUMERIC como texto; la API expone el precio como número. */
function normalizarItem(fila) {
  if (!fila) return null;
  return {
    ...fila,
    price: fila.price === null || fila.price === undefined ? null : Number(fila.price),
  };
}

function construirFiltros({ userId, q, bought }) {
  // El dueño siempre está en la primera condición: no hay alcance global.
  const condiciones = ['w.user_id = $1'];
  const valores = [userId];

  if (bought === true) {
    condiciones.push('w.bought_at IS NOT NULL');
  } else if (bought === false) {
    condiciones.push('w.bought_at IS NULL');
  }

  if (q && q.trim() !== '') {
    valores.push(patronContiene(q.trim()));
    condiciones.push(
      `(w.title ILIKE $${valores.length} ${ESCAPE_LIKE} OR w.author ILIKE $${valores.length} ${ESCAPE_LIKE})`
    );
  }

  return { valores, where: `WHERE ${condiciones.join(' AND ')}` };
}

/**
 * Lista los ítems del usuario con paginación obligatoria.
 * @returns {Promise<{rows: object[], total: number, page: number, limit: number}>}
 */
async function getWishlist({
  userId,
  page = 1,
  limit = 20,
  q,
  bought,
  sort = 'priority',
  order = 'asc',
} = {}) {
  const { pagina, tamano, offset } = normalizarPaginacion({ page, limit });
  const { valores, where } = construirFiltros({ userId, q, bought });

  const columna =
    Object.prototype.hasOwnProperty.call(COLUMNAS_ORDEN, sort) && COLUMNAS_ORDEN[sort]
      ? COLUMNAS_ORDEN[sort]
      : COLUMNAS_ORDEN.priority;
  const direccion = order === 'desc' ? 'DESC' : 'ASC';

  const totalResultado = await getPool().query(
    `SELECT COUNT(*)::int AS total FROM wishlist_items w ${where}`,
    valores
  );

  const filasResultado = await getPool().query(
    `SELECT w.*
       FROM wishlist_items w
       ${where}
      ORDER BY ${columna} ${direccion}, w.id ${direccion}
      LIMIT $${valores.length + 1} OFFSET $${valores.length + 2}`,
    [...valores, tamano, offset]
  );

  return {
    rows: filasResultado.rows.map(normalizarItem),
    total: totalResultado.rows[0].total,
    page: pagina,
    limit: tamano,
  };
}

/**
 * Comprueba que el libro que se quiere asociar exista y sea del usuario.
 * Evita que un book_id ajeno se cuele por la FK y filtre datos de otros.
 * Lanza un error con `code = WISHLIST_BOOK_INVALID` que el controlador
 * traduce a 400.
 */
async function asegurarLibroPropio(bookId, userId) {
  if (bookId === undefined || bookId === null) return;

  const resultado = await getPool().query('SELECT id FROM books WHERE id = $1 AND user_id = $2', [
    bookId,
    userId,
  ]);

  if (resultado.rows.length === 0) {
    const error = new Error('El libro asociado no existe o no pertenece al usuario');
    error.code = 'WISHLIST_BOOK_INVALID';
    error.status = 400;
    throw error;
  }
}

/** Alta de un ítem. El userId siempre viene de la sesión. */
async function createWishlistItem({ userId, ...datos } = {}) {
  await asegurarLibroPropio(datos.book_id, userId);

  const resultado = await getPool().query(INSERT_WISHLIST_SQL, [
    datos.title,
    datos.author ?? '',
    datos.genre ?? null,
    datos.priority ?? 3,
    datos.price ?? null,
    datos.notes ?? '',
    datos.book_id ?? null,
    userId,
  ]);

  return normalizarItem(resultado.rows[0]);
}

/**
 * Actualiza solo los campos enviados y solo si el ítem es del usuario.
 * Devuelve null cuando no hay filas: el controlador responde 404.
 */
async function updateWishlistItem(id, { userId, datos = {} } = {}) {
  // null explícito desvincula el libro; undefined no se toca.
  if (datos.book_id !== undefined) {
    await asegurarLibroPropio(datos.book_id, userId);
  }

  const asignaciones = [];
  const valores = [];

  for (const campo of CAMPOS_EDITABLES) {
    if (datos[campo] !== undefined) {
      valores.push(datos[campo]);
      asignaciones.push(`${campo} = $${valores.length}`);
    }
  }

  if (asignaciones.length === 0) return null;

  valores.push(id);
  const indiceId = valores.length;
  valores.push(userId);
  const indiceUsuario = valores.length;

  const resultado = await getPool().query(
    `UPDATE wishlist_items
        SET ${asignaciones.join(', ')}
      WHERE id = $${indiceId} AND user_id = $${indiceUsuario}
      RETURNING *`,
    valores
  );

  return normalizarItem(resultado.rows[0] || null);
}

/** Elimina el ítem solo si es del usuario. null → 404 en el controlador. */
async function deleteWishlistItem(id, { userId } = {}) {
  const resultado = await getPool().query(
    'DELETE FROM wishlist_items WHERE id = $1 AND user_id = $2 RETURNING id',
    [id, userId]
  );
  return resultado.rows[0] || null;
}

module.exports = {
  getWishlist,
  createWishlistItem,
  updateWishlistItem,
  deleteWishlistItem,
  normalizarItem,
  COLUMNAS_ORDEN,
  CAMPOS_EDITABLES,
};
