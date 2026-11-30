// ============================================================
// services/loanService.js
// Lógica de negocio de los préstamos de libros. Todo el SQL usa
// parámetros ($n); los filtros de estado salen de una lista blanca.
//
// La propiedad se resuelve en el mismo WHERE del INSERT/SELECT/UPDATE:
// un préstamo ajeno no se distingue de uno que no existe (el
// controlador responde 404 en ambos casos). Al crear, además, el
// INSERT ... SELECT exige que el libro sea del mismo usuario.
// ============================================================
const { getPool } = require('../config/db');
const { normalizarPaginacion } = require('./sql');

// Condiciones de estado. `overdue` es un subconjunto de `active`:
// ambos siguen sin devolverse, pero `overdue` ya pasó el vencimiento.
const ESTADOS = Object.freeze({
  active: 'l.returned_at IS NULL',
  overdue: 'l.returned_at IS NULL AND l.due_date < CURRENT_DATE',
  returned: 'l.returned_at IS NOT NULL',
});

// Campos que un PUT puede modificar. `user_id`, `book_id` y
// `returned_at` quedan fuera a propósito: el dueño sale de la sesión,
// el libro no se cambia y la devolución tiene su propio endpoint.
const CAMPOS_EDITABLES = Object.freeze(['loaned_to', 'due_date', 'notes']);

// Proyección común del listado, con la fecha DATE como AAAA-MM-DD (pg
// la convertiría en un Date a medianoche y el día podría correrse de
// zona horaria) y el estado ya calculado para el frontend.
const COLUMNAS_PRESTAMO = `l.id,
       l.user_id,
       l.book_id,
       l.loaned_to,
       l.loaned_at,
       to_char(l.due_date, 'YYYY-MM-DD') AS due_date,
       l.returned_at,
       l.notes,
       CASE
         WHEN l.returned_at IS NOT NULL THEN 'returned'
         WHEN l.due_date < CURRENT_DATE THEN 'overdue'
         ELSE 'active'
       END AS state,
       b.title AS book_title,
       b.author AS book_author`;

// Igual que COLUMNAS_PRESTAMO, pero sin alias de tabla porque se usa en
// RETURNING (INSERT/UPDATE no permiten prefijar las columnas).
const COLUMNAS_RETURNING = `id,
       user_id,
       book_id,
       loaned_to,
       loaned_at,
       to_char(due_date, 'YYYY-MM-DD') AS due_date,
       returned_at,
       notes,
       CASE
         WHEN returned_at IS NOT NULL THEN 'returned'
         WHEN due_date < CURRENT_DATE THEN 'overdue'
         ELSE 'active'
       END AS state`;

/** Convierte el Date de zod a una fecha AAAA-MM-DD para columnas DATE/TIMESTAMP. */
function fechaISO(valor) {
  if (!(valor instanceof Date)) return valor;
  return valor.toISOString().slice(0, 10);
}

/** Error de negocio: el préstamo existe, es del usuario, pero ya volvió. */
function errorYaDevuelto() {
  const error = new Error('El préstamo ya fue devuelto');
  error.code = 'LOAN_ALREADY_RETURNED';
  error.status = 409;
  return error;
}

/**
 * Lista los préstamos del usuario con paginación obligatoria.
 * @returns {Promise<{rows: object[], total: number, page: number, limit: number}>}
 */
async function getLoans({ userId, page = 1, limit = 20, state, book_id: bookId } = {}) {
  const { pagina, tamano, offset } = normalizarPaginacion({ page, limit });
  const condiciones = ['l.user_id = $1'];
  const valores = [userId];

  if (state && Object.prototype.hasOwnProperty.call(ESTADOS, state)) {
    condiciones.push(ESTADOS[state]);
  }
  if (bookId !== undefined && bookId !== null) {
    valores.push(bookId);
    condiciones.push(`l.book_id = $${valores.length}`);
  }

  const where = `WHERE ${condiciones.join(' AND ')}`;

  const totalResultado = await getPool().query(
    `SELECT COUNT(*)::int AS total FROM loans l ${where}`,
    valores
  );

  const filasResultado = await getPool().query(
    `SELECT ${COLUMNAS_PRESTAMO}
       FROM loans l
       JOIN books b ON b.id = l.book_id AND b.user_id = l.user_id
       ${where}
      ORDER BY l.loaned_at DESC, l.id DESC
      LIMIT $${valores.length + 1} OFFSET $${valores.length + 2}`,
    [...valores, tamano, offset]
  );

  return {
    rows: filasResultado.rows,
    total: totalResultado.rows[0].total,
    page: pagina,
    limit: tamano,
  };
}

/**
 * Registra un préstamo. El INSERT ... SELECT solo inserta si el libro
 * existe y pertenece al usuario; si no, devuelve null y el controlador
 * responde 404 sin revelar si el libro es ajeno.
 */
async function createLoan({
  userId,
  book_id: bookId,
  loaned_to: loanedTo,
  loaned_at: loanedAt,
  due_date: dueDate,
  notes = '',
} = {}) {
  if (bookId === undefined || bookId === null || !loanedTo || !dueDate) return null;

  const resultado = await getPool().query(
    `INSERT INTO loans (user_id, book_id, loaned_to, loaned_at, due_date, notes)
     SELECT b.user_id, b.id, $3, COALESCE($4::timestamp, CURRENT_TIMESTAMP), $5::date, $6
       FROM books b
      WHERE b.id = $1 AND b.user_id = $2
     RETURNING ${COLUMNAS_RETURNING}`,
    [bookId, userId, loanedTo, loanedAt ? fechaISO(loanedAt) : null, fechaISO(dueDate), notes ?? '']
  );

  return resultado.rows[0] || null;
}

/**
 * Actualiza solo los campos enviados y solo si el préstamo es del
 * usuario y sigue sin devolverse. Devuelve null cuando no existe o es
 * ajeno (404); lanza LOAN_ALREADY_RETURNED si ya volvió (409).
 */
async function updateLoan(id, { userId, datos = {} } = {}) {
  const asignaciones = [];
  const valores = [];

  for (const campo of CAMPOS_EDITABLES) {
    if (datos[campo] !== undefined) {
      valores.push(campo === 'due_date' ? fechaISO(datos[campo]) : datos[campo]);
      asignaciones.push(`${campo} = $${valores.length}`);
    }
  }
  if (asignaciones.length === 0) return null;

  valores.push(id);
  const indiceId = valores.length;
  valores.push(userId);
  const indiceUsuario = valores.length;

  const resultado = await getPool().query(
    `UPDATE loans
        SET ${asignaciones.join(', ')}
      WHERE id = $${indiceId}
        AND user_id = $${indiceUsuario}
        AND returned_at IS NULL
      RETURNING ${COLUMNAS_RETURNING}`,
    valores
  );
  if (resultado.rows[0]) return resultado.rows[0];

  // No hubo filas: distinguimos "no existe / es ajeno" de "ya devuelto".
  const existente = await getPool().query('SELECT id FROM loans WHERE id = $1 AND user_id = $2', [
    id,
    userId,
  ]);
  if (existente.rows[0]) throw errorYaDevuelto();
  return null;
}

/**
 * Marca el préstamo como devuelto. Sin `returned_at` usa la fecha y
 * hora actuales; con una fecha permite registrar devoluciones pasadas.
 * Un préstamo ajeno o inexistente devuelve null (404); uno ya devuelto
 * lanza LOAN_ALREADY_RETURNED (409).
 */
async function returnLoan(id, { userId, returned_at: returnedAt } = {}) {
  const resultado = await getPool().query(
    `UPDATE loans
        SET returned_at = COALESCE($3::timestamp, CURRENT_TIMESTAMP)
      WHERE id = $1
        AND user_id = $2
        AND returned_at IS NULL
      RETURNING ${COLUMNAS_RETURNING}`,
    [id, userId, returnedAt ? fechaISO(returnedAt) : null]
  );
  if (resultado.rows[0]) return resultado.rows[0];

  const existente = await getPool().query('SELECT id FROM loans WHERE id = $1 AND user_id = $2', [
    id,
    userId,
  ]);
  if (existente.rows[0]) throw errorYaDevuelto();
  return null;
}

module.exports = {
  getLoans,
  createLoan,
  updateLoan,
  returnLoan,
  ESTADOS,
  CAMPOS_EDITABLES,
  fechaISO,
};
