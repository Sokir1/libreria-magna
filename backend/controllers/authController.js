// ============================================================
// controllers/authController.js
// Registro, login, logout, sesión y perfil.
// La entrada ya llega validada y normalizada por middleware/validate.
// ============================================================
const authService = require('../services/authService');
const { config } = require('../config/env');
const {
  responderError,
  esViolacionDeUnicidad,
  esDatoDemasiadoLargo,
} = require('./helpers');

function usuarioDeSesion(user) {
  return { id: user.id, name: user.name, email: user.email, role: user.role };
}

// POST /api/auth/register
async function register(req, res) {
  const { name, email, password } = req.body;
  const correo = email.toLowerCase();

  if (await authService.findUserByEmail(correo)) {
    return responderError(req, res, 409, 'Ese correo ya está registrado');
  }

  let user;
  try {
    user = await authService.createUser({ name, email: correo, password });
  } catch (error) {
    // Carrera entre la comprobación anterior y el INSERT: la restricción
    // UNIQUE de PostgreSQL sigue garantizando el 409.
    if (esViolacionDeUnicidad(error)) {
      return responderError(req, res, 409, 'Ese correo ya está registrado');
    }
    if (esDatoDemasiadoLargo(error)) {
      return responderError(req, res, 400, 'Alguno de los datos supera el largo permitido');
    }
    throw error;
  }

  req.session.user = usuarioDeSesion(user);
  return res.status(201).json({
    message: 'Usuario registrado exitosamente',
    user: req.session.user,
  });
}

// POST /api/auth/login
async function login(req, res) {
  const { email, password } = req.body;
  const user = await authService.findUserByEmail(email.toLowerCase());

  // Mismo mensaje para correo inexistente y contraseña incorrecta.
  if (!user || !(await authService.validatePassword(password, user.password))) {
    return responderError(req, res, 401, 'Correo o contraseña incorrectos');
  }

  req.session.user = usuarioDeSesion(user);
  return res.json({ message: 'Sesión iniciada', user: req.session.user });
}

// POST /api/auth/logout
function logout(req, res) {
  req.session.destroy((error) => {
    if (error) return responderError(req, res, 500, 'Error al cerrar sesión');
    res.clearCookie(config.sessionCookieName);
    return res.json({ message: 'Sesión cerrada' });
  });
}

// GET /api/auth/me
function me(req, res) {
  if (!req.session.user) return responderError(req, res, 401, 'No hay sesión activa');
  return res.json({ user: req.session.user });
}

// PUT /api/auth/profile
async function updateProfile(req, res) {
  let user;
  try {
    user = await authService.updateProfile(req.session.user.id, req.body);
  } catch (error) {
    if (esDatoDemasiadoLargo(error)) {
      return responderError(req, res, 400, 'Alguno de los datos supera el largo permitido');
    }
    throw error;
  }
  if (!user) return responderError(req, res, 404, 'Usuario no encontrado');

  req.session.user = usuarioDeSesion(user);
  return res.json({ message: 'Perfil actualizado', user });
}

module.exports = { register, login, logout, me, updateProfile };
