// ============================================================
// controllers/userController.js
// Gestión de usuarios del panel de administración.
// ============================================================
const authService = require('../services/authService');
const auditService = require('../services/auditService');
const coverService = require('../services/coverService');
const { responderError, responderLista } = require('./helpers');

const { ACCIONES } = auditService;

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
  const id = Number(req.params.id);
  if (id === req.session.user.id) {
    return responderError(req, res, 400, 'No puedes cambiar tu propio rol');
  }

  // El rol previo enriquece la auditoría; el guard atómico decide adentro de
  // la transacción si el cambio deja la aplicación sin administradores.
  const anterior = await authService.findUserById(id);
  const { guardado, usuario: user } = await authService.cambiarRolConGuarda(id, req.body.role);

  if (!guardado) {
    return responderError(req, res, 409, 'No puedes quitar el último administrador.');
  }
  if (!user) return responderError(req, res, 404, 'Usuario no encontrado');

  await auditService.registrar({
    accion: ACCIONES.USER_ROLE_CHANGED,
    actorUserId: req.session.user.id,
    targetType: 'user',
    targetId: user.id,
    metadata: {
      previous_role: anterior ? anterior.role : null,
      role: user.role,
    },
    req,
  });

  return res.json({ message: 'Rol actualizado', user });
}

// DELETE /api/users/:id
async function deleteUser(req, res) {
  const id = Number(req.params.id);
  if (id === req.session.user.id) {
    return responderError(req, res, 400, 'No puedes eliminar tu propio usuario');
  }

  const { eliminado, ultimoAdmin } = await authService.eliminarUsuarioConGuarda(id);
  if (ultimoAdmin) {
    return responderError(req, res, 409, 'No puedes eliminar el último administrador.');
  }
  if (!eliminado) return responderError(req, res, 404, 'Usuario no encontrado');

  // Limpia las sesiones persistidas del usuario borrado y sus portadas locales
  // (los libros caen por ON DELETE CASCADE en PostgreSQL).
  await authService.revokeSessions(id);
  await coverService.eliminarPortadasDeUsuario(id).catch(() => {});

  await auditService.registrar({
    accion: ACCIONES.USER_DELETED,
    actorUserId: req.session.user.id,
    targetType: 'user',
    targetId: id,
    metadata: null,
    req,
  });

  return res.json({ message: 'Usuario eliminado' });
}

module.exports = { getUsers, updateRole, deleteUser };
