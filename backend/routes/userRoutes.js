// ============================================================
// routes/userRoutes.js
// Rutas de gestión de usuarios (solo admin)
// ============================================================
const express = require('express');
const userController = require('../controllers/userController');
const { asyncHandler } = require('../controllers/helpers');
const { requireAdmin } = require('../middleware/auth');
const { validate, validateParams, validateQuery } = require('../middleware/validate');
const { consultaUsuarios, actualizarRol, idParams } = require('../schemas');

const router = express.Router();

router.get(
  '/',
  requireAdmin,
  validateQuery(consultaUsuarios),
  asyncHandler(userController.getUsers)
);
router.put(
  '/:id/role',
  requireAdmin,
  validate({ params: idParams, body: actualizarRol }),
  asyncHandler(userController.updateRole)
);
router.delete(
  '/:id',
  requireAdmin,
  validateParams(idParams),
  asyncHandler(userController.deleteUser)
);

module.exports = router;
