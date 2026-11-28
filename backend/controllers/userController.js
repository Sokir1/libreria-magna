// ============================================================
// controllers/userController.js
// Gestión de usuarios del panel de administración.
// ============================================================
const authService = require('../services/authService');
const { responderError, responderLista } = require('./helpers');

// GET /api/users?page=&limit=&q=&role=
async function getUsers(req, res) {
  const { page, limit, q, role } = req.query;
  const { rows, total } = await authService.getUsers({ page, limit, q, role });

  return responderLista(res, {
    filas: rows,
    total,
    page,
    limit,
    alias: 'users',
  });
}

// PUT /api/users/:id/role
async function updateRole(req, res) {
  const user = await authService.updateUserRole(req.params.id, req.body.role);
  if (!user) return responderError(req, res, 404, 'Usuario no encontrado');
  return res.json({ message: 'Rol actualizado', user });
}

// DELETE /api/users/:id
async function deleteUser(req, res) {
  const id = Number(req.params.id);
  if (id === req.session.user.id) {
    return responderError(req, res, 400, 'No puedes eliminar tu propio usuario');
  }

  const eliminado = await authService.deleteUser(id);
  if (!eliminado) return responderError(req, res, 404, 'Usuario no encontrado');
  return res.json({ message: 'Usuario eliminado' });
}

module.exports = { getUsers, updateRole, deleteUser };
