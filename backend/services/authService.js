// ============================================================
// services/authService.js
// Lógica de negocio de usuarios: autenticación, listado paginado,
// roles y perfil.
// ============================================================
const { getPool } = require('../config/db');
const bcrypt = require('bcrypt');
const { patronContiene, normalizarPaginacion } = require('./sql');

const SALT_ROUNDS = 10;
const ESCAPE_LIKE = "ESCAPE '\\'";

async function findUserByEmail(email) {
  const resultado = await getPool().query('SELECT * FROM users WHERE email = $1', [email]);
  return resultado.rows[0] || null;
}

async function findUserById(id) {
  const resultado = await getPool().query(
    'SELECT id, name, email, role, avatar_url, created_at FROM users WHERE id = $1',
    [id]
  );
  return resultado.rows[0] || null;
}

async function createUser({ name, email, password, role = 'user' }) {
  const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);
  const resultado = await getPool().query(
    `INSERT INTO users (name, email, password, role)
     VALUES ($1, $2, $3, $4)
     RETURNING id, name, email, role, avatar_url, created_at`,
    [name, email, hashedPassword, role]
  );
  return resultado.rows[0];
}

async function validatePassword(plainPassword, hashedPassword) {
  return bcrypt.compare(plainPassword, hashedPassword);
}

/** Hash de la contraseña del usuario, solo para verificar la contraseña actual. */
async function getPasswordHash(userId) {
  const resultado = await getPool().query('SELECT password FROM users WHERE id = $1', [userId]);
  return resultado.rows[0] ? resultado.rows[0].password : null;
}

/**
 * Reemplaza la contraseña del usuario por su hash bcrypt.
 * Devuelve la fila pública (nunca la columna `password`).
 */
async function updatePassword(userId, password) {
  const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);
  const resultado = await getPool().query(
    `UPDATE users SET password = $1
      WHERE id = $2
      RETURNING id, name, email, role, avatar_url, created_at`,
    [hashedPassword, userId]
  );
  return resultado.rows[0] || null;
}

/**
 * Borra de la tabla `session` todas las sesiones persistidas del usuario.
 * Se llama al cambiar la contraseña: una sesión robada muere en la próxima
 * petición, sin esperar a que expire. El id se compara como texto porque
 * `sess` es JSONB (`sess->'user'->>'id'` devuelve una cadena).
 */
async function revokeSessions(userId) {
  await getPool().query("DELETE FROM session WHERE sess->'user'->>'id' = $1", [String(userId)]);
}

/** Listado paginado del panel admin, con búsqueda opcional por nombre/email. */
async function getUsers({ page = 1, limit = 20, q, role } = {}) {
  const { pagina, tamano, offset } = normalizarPaginacion({ page, limit });
  const condiciones = [];
  const valores = [];

  if (role) {
    valores.push(role);
    condiciones.push(`u.role = $${valores.length}`);
  }
  if (q && q.trim() !== '') {
    valores.push(patronContiene(q.trim()));
    condiciones.push(
      `(u.name ILIKE $${valores.length} ${ESCAPE_LIKE} OR u.email ILIKE $${valores.length} ${ESCAPE_LIKE})`
    );
  }
  const where = condiciones.length > 0 ? `WHERE ${condiciones.join(' AND ')}` : '';

  const totalResultado = await getPool().query(
    `SELECT COUNT(*)::int AS total FROM users u ${where}`,
    valores
  );
  const filasResultado = await getPool().query(
    `SELECT u.id, u.name, u.email, u.role, u.avatar_url, u.created_at
       FROM users u
       ${where}
      ORDER BY u.created_at DESC, u.id DESC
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

async function updateUserRole(userId, newRole) {
  const resultado = await getPool().query(
    'UPDATE users SET role = $1 WHERE id = $2 RETURNING id, name, email, role',
    [newRole, userId]
  );
  return resultado.rows[0] || null;
}

async function deleteUser(userId) {
  const resultado = await getPool().query('DELETE FROM users WHERE id = $1 RETURNING id', [userId]);
  return resultado.rows[0] || null;
}

/** Actualiza solo los campos de perfil permitidos. */
async function updateProfile(userId, { name, avatar_url } = {}) {
  const asignaciones = [];
  const valores = [];

  if (name !== undefined) {
    valores.push(name);
    asignaciones.push(`name = $${valores.length}`);
  }
  if (avatar_url !== undefined) {
    valores.push(avatar_url);
    asignaciones.push(`avatar_url = $${valores.length}`);
  }
  if (asignaciones.length === 0) return null;

  valores.push(userId);
  const resultado = await getPool().query(
    `UPDATE users
        SET ${asignaciones.join(', ')}
      WHERE id = $${valores.length}
      RETURNING id, name, email, role, avatar_url, created_at`,
    valores
  );
  return resultado.rows[0] || null;
}

module.exports = {
  findUserByEmail,
  findUserById,
  createUser,
  validatePassword,
  getPasswordHash,
  updatePassword,
  revokeSessions,
  getUsers,
  updateUserRole,
  deleteUser,
  updateProfile,
};
