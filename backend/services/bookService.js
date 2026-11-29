// ============================================================
// services/bookService.js
// Lógica de negocio del CRUD de libros. Todo el SQL usa
// parámetros ($n); solo las columnas de orden salen de una lista
// blanca, nunca de la entrada del cliente.
// ============================================================
const { getPool } = require('../config/db');
const { patronContiene, normalizarPaginacion } = require('./sql');

const ESCAPE_LIKE = "ESCAPE '\\'";

// Lista blanca de columnas de orden. La clave es el valor aceptado
// por la API y el valor es el identificador SQL permitido.
const COLUMNAS_ORDEN = Object.freeze({
  updated_at: 'b.updated_at',
  title: 'b.title',
  author: 'b.author',
  rating: 'b.rating',
});

function construirFiltros({ userId, q, status }) {
  const condiciones = [];
  const valores = [];

  if (userId !== null && userId !== undefined) {
    valores.push(userId);
    condiciones.push(`b.user_id = $${valores.length}`);
  }
  if (status) {
    valores.push(status);
    condiciones.push(`b.status = $${valores.length}`);
  }
  if (q && q.trim() !== '') {
    valores.push(patronContiene(q.trim()));
    condiciones.push(
      `(b.title ILIKE $${valores.length} ${ESCAPE_LIKE} OR b.author ILIKE $${valores.length} ${ESCAPE_LIKE})`
    );
  }

  return {
    valores,
    where: condiciones.length > 0 ? `WHERE ${condiciones.join(' AND ')}` : '',
  };
}

/**
 * Lista libros paginados. `userId = null` significa "todos" y solo se
 * usa desde el controlador cuando la sesión es de administrador.
 * `limit = null` desactiva la paginación (compatibilidad con ?all=true).
 */
async function getBooks({
  userId = null,
  page = 1,
  limit = 20,
  q,
  status,
  sort = 'updated_at',
  order = 'desc',
} = {}) {
  const sinLimite = limit === null;
  const { pagina, tamano, offset } = normalizarPaginacion({ page, limit });
  const { valores, where } = construirFiltros({ userId, q, status });

  const columna =
    Object.prototype.hasOwnProperty.call(COLUMNAS_ORDEN, sort) && COLUMNAS_ORDEN[sort]
      ? COLUMNAS_ORDEN[sort]
      : COLUMNAS_ORDEN.updated_at;
  const direccion = order === 'asc' ? 'ASC' : 'DESC';

  const totalResultado = await getPool().query(
    `SELECT COUNT(*)::int AS total FROM books b ${where}`,
    valores
  );

  const limiteSql = sinLimite
    ? ''
    : `LIMIT $${valores.length + 1} OFFSET $${valores.length + 2}`;
  const parametrosFilas = sinLimite ? valores : [...valores, tamano, offset];

  const filasResultado = await getPool().query(
    `SELECT b.*, u.name AS owner_name
       FROM books b
       JOIN users u ON u.id = b.user_id
       ${where}
      ORDER BY ${columna} ${direccion}, b.id ${direccion}
      ${limiteSql}`,
    parametrosFilas
  );

  return {
    rows: filasResultado.rows,
    total: totalResultado.rows[0].total,
    page: pagina,
    limit: sinLimite ? null : tamano,
  };
}

/**
 * Devuelve el libro solo si existe y pertenece al usuario o si quien
 * consulta es administrador. Un null se traduce a 404 en el controlador.
 */
async function getBookById(id, { userId = null, isAdmin = false } = {}) {
  const resultado = await getPool().query(
    `SELECT b.*, u.name AS owner_name
       FROM books b
       JOIN users u ON u.id = b.user_id
      WHERE b.id = $1 AND ($2::boolean OR b.user_id = $3::integer)`,
    [id, Boolean(isAdmin), userId]
  );
  return resultado.rows[0] || null;
}

async function createBook({
  title,
  author,
  genre,
  status,
  rating,
  notes,
  cover_url,
  userId,
}) {
  const resultado = await getPool().query(
    `INSERT INTO books (title, author, genre, status, rating, notes, cover_url, user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [
      title,
      author,
      genre ?? 'General',
      status ?? 'por_leer',
      rating ?? 0,
      notes ?? '',
      cover_url ?? '',
      userId,
    ]
  );
  return resultado.rows[0];
}

/**
 * Actualiza solo los campos enviados. La condición de propiedad va en
 * el mismo UPDATE, así no hay ventana entre comprobar y escribir.
 */
async function updateBook(id, { userId = null, isAdmin = false, datos = {} } = {}) {
  const asignaciones = [];
  const valores = [];

  for (const campo of ['title', 'author', 'genre', 'status', 'rating', 'notes', 'cover_url']) {
    if (datos[campo] !== undefined) {
      valores.push(datos[campo]);
      asignaciones.push(`${campo} = $${valores.length}`);
    }
  }
  if (asignaciones.length === 0) return null;

  valores.push(id);
  const indiceId = valores.length;
  valores.push(Boolean(isAdmin));
  const indiceAdmin = valores.length;
  valores.push(userId);
  const indiceUsuario = valores.length;

  const resultado = await getPool().query(
    `UPDATE books
        SET ${asignaciones.join(', ')}, updated_at = CURRENT_TIMESTAMP
      WHERE id = $${indiceId}
        AND ($${indiceAdmin}::boolean OR user_id = $${indiceUsuario}::integer)
      RETURNING *`,
    valores
  );
  return resultado.rows[0] || null;
}

/** Elimina el libro solo si es del usuario (o si es admin). null → 404. */
async function deleteBook(id, { userId = null, isAdmin = false } = {}) {
  const resultado = await getPool().query(
    `DELETE FROM books
      WHERE id = $1 AND ($2::boolean OR user_id = $3::integer)
      RETURNING id`,
    [id, Boolean(isAdmin), userId]
  );
  return resultado.rows[0] || null;
}

/** Resumen del usuario en una sola consulta con agregados FILTER. */
async function getStats(userId) {
  const resultado = await getPool().query(
    `SELECT
        COUNT(*)::int AS total,
        (COUNT(*) FILTER (WHERE status = 'leido'))::int AS leidos,
        (COUNT(*) FILTER (WHERE status = 'leyendo'))::int AS leyendo,
        (COUNT(*) FILTER (WHERE status = 'por_leer'))::int AS por_leer,
        (COUNT(*) FILTER (WHERE status = 'abandonado'))::int AS abandonados,
        COALESCE((AVG(rating) FILTER (WHERE rating > 0))::float, 0) AS promedio_rating
       FROM books
      WHERE user_id = $1`,
    [userId]
  );

  const fila = resultado.rows[0];
  return {
    total: fila.total,
    leidos: fila.leidos,
    leyendo: fila.leyendo,
    por_leer: fila.por_leer,
    abandonados: fila.abandonados,
    promedio_rating: Number(fila.promedio_rating || 0).toFixed(1),
  };
}

/**
 * Compatibilidad con /api/books/search: reutiliza getBooks para no
 * duplicar SQL. La búsqueda es el mismo listado con `q`.
 */
async function searchBooks(userId, query, opciones = {}) {
  return getBooks({ ...opciones, userId, q: query });
}

module.exports = {
  getBooks,
  getBookById,
  createBook,
  updateBook,
  deleteBook,
  getStats,
  searchBooks,
};
