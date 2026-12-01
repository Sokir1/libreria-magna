// ============================================================
// controllers/authController.js
// Registro, login, logout, sesión y perfil.
// La entrada ya llega validada y normalizada por middleware/validate.
// ============================================================
const authService = require('../services/authService');
const auditService = require('../services/auditService');
const { config } = require('../config/env');
const { responderError, esViolacionDeUnicidad, esDatoDemasiadoLargo } = require('./helpers');

const { ACCIONES } = auditService;

// Nunca sobreviven a la regeneración: son el estado autenticado que un
// atacante podría fijar antes del login. `cookie` lo reconstruye
// express-session con el nuevo id.
const CLAVES_DE_SESION_NO_CONSERVADAS = new Set(['user', 'passport', 'cookie']);

function usuarioDeSesion(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    avatar_url: user.avatar_url ?? '',
    created_at: user.created_at ?? null,
  };
}

/**
 * Regenera el id de sesión y conserva únicamente el estado no autenticado.
 *
 * Se ejecuta antes de asociar `req.session.user` en login, registro y
 * callback de Google: así un id de sesión fijado por un atacante deja de
 * ser válido en cuanto la víctima se autentica.
 *
 * @param {import('express').Request} req
 * @returns {Promise<import('express-session').Session>}
 */
function regenerateSession(req) {
  return new Promise((resolve, reject) => {
    if (!req.session || typeof req.session.regenerate !== 'function') {
      reject(new Error('La sesión no está disponible para regenerar'));
      return;
    }

    const estadoNoAutenticado = {};
    for (const clave of Object.keys(req.session)) {
      if (!CLAVES_DE_SESION_NO_CONSERVADAS.has(clave)) {
        estadoNoAutenticado[clave] = req.session[clave];
      }
    }

    req.session.regenerate((error) => {
      if (error) {
        reject(error);
        return;
      }

      for (const [clave, valor] of Object.entries(estadoNoAutenticado)) {
        req.session[clave] = valor;
      }
      resolve(req.session);
    });
  });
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

  await regenerateSession(req);
  req.session.user = usuarioDeSesion(user);

  await auditService.registrar({
    accion: ACCIONES.AUTH_REGISTER,
    actorUserId: user.id,
    targetType: 'user',
    targetId: user.id,
    metadata: { email: user.email },
    req,
  });

  return res.status(201).json({
    message: 'Usuario registrado exitosamente',
    user: req.session.user,
  });
}

// POST /api/auth/login
async function login(req, res) {
  const { email, password } = req.body;
  const correo = email.toLowerCase();
  const user = await authService.findUserByEmail(correo);

  // Mismo mensaje para correo inexistente y contraseña incorrecta.
  if (!user || !(await authService.validatePassword(password, user.password))) {
    await auditService.registrar({
      accion: ACCIONES.AUTH_LOGIN_FAILED,
      actorUserId: null,
      targetType: user ? 'user' : null,
      targetId: user ? user.id : null,
      metadata: { email: correo },
      req,
    });
    return responderError(req, res, 401, 'Correo o contraseña incorrectos');
  }

  await regenerateSession(req);
  req.session.user = usuarioDeSesion(user);

  await auditService.registrar({
    accion: ACCIONES.AUTH_LOGIN,
    actorUserId: user.id,
    targetType: 'user',
    targetId: user.id,
    metadata: { email: user.email, metodo: 'password' },
    req,
  });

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

const { verificarUsuarioDeSesion } = require('../middleware/auth');

// GET /api/auth/me
async function me(req, res) {
  const { estado } = await verificarUsuarioDeSesion(req);
  if (estado !== 'vigente') return responderError(req, res, 401, 'No hay sesión activa');
  return res.json({ user: req.session.user });
}

// GET /api/auth/google/callback (después de passport.authenticate)
async function googleCallback(req, res) {
  if (!req.user) return res.redirect('/login.html?error=google');

  await regenerateSession(req);
  req.session.user = usuarioDeSesion(req.user);

  await auditService.registrar({
    accion: ACCIONES.AUTH_LOGIN,
    actorUserId: req.user.id,
    targetType: 'user',
    targetId: req.user.id,
    metadata: { email: req.user.email, metodo: 'google' },
    req,
  });

  return res.redirect('/dashboard.html');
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

// PUT /api/auth/password
async function updatePassword(req, res) {
  const { currentPassword, newPassword } = req.body;
  const userId = req.session.user.id;

  // La contraseña actual se comprueba contra el hash real de la base; el
  // cuerpo nunca puede elegir a qué usuario se le cambia la contraseña.
  const hashActual = await authService.getPasswordHash(userId);
  if (!hashActual) return responderError(req, res, 401, 'No hay sesión activa');

  if (!(await authService.validatePassword(currentPassword, hashActual))) {
    await auditService.registrar({
      accion: ACCIONES.AUTH_PASSWORD_CHANGE_FAILED,
      actorUserId: userId,
      targetType: 'user',
      targetId: userId,
      metadata: { motivo: 'contraseña actual incorrecta' },
      req,
    });
    return responderError(req, res, 400, 'La contraseña actual no es correcta');
  }

  // Revocar ANTES del UPDATE: si el UPDATE falla, la sesión robada ya murió;
  // al revés quedaría viva hasta el próximo cambio de clave. La sesión de esta
  // petición se regenera más abajo y sobrevive al cambio.
  await authService.revokeSessions(userId);

  const user = await authService.updatePassword(userId, newPassword);
  if (!user) return responderError(req, res, 404, 'Usuario no encontrado');

  // Igual que en login y registro: el id de sesión anterior deja de valer
  // en cuanto cambia una credencial.
  await regenerateSession(req);
  req.session.user = usuarioDeSesion(user);

  await auditService.registrar({
    accion: ACCIONES.AUTH_PASSWORD_CHANGED,
    actorUserId: userId,
    targetType: 'user',
    targetId: userId,
    req,
  });

  return res.json({ message: 'Contraseña actualizada', user: req.session.user });
}

module.exports = {
  register,
  login,
  logout,
  me,
  googleCallback,
  updateProfile,
  updatePassword,
  regenerateSession,
};
