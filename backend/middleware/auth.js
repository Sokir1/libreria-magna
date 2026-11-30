// ============================================================
// middleware/auth.js
// Middleware para proteger rutas que requieren autenticación.
//
// La sesión guarda una copia mínima del usuario, pero el rol y la
// existencia se vuelven a comprobar en PostgreSQL en cada petición
// protegida. Así una baja o una degradación de rol rijan de
// inmediato, sin esperar a que la persona vuelva a iniciar sesión.
// ============================================================
const authService = require('../services/authService');

function respuestaSinSesion(res, mensaje) {
  return res.status(401).json({ error: mensaje });
}

/** Destruye la sesión sin romper la respuesta si el almacén falla. */
function destruirSesion(req) {
  return new Promise((resolve) => {
    if (!req.session || typeof req.session.destroy !== 'function') {
      resolve();
      return;
    }

    req.session.destroy((error) => {
      if (error && req.log) {
        req.log.warn({ err: error }, 'No se pudo destruir una sesión invalidada');
      }
      resolve();
    });
  });
}

/**
 * Comprueba que el usuario de la sesión siga existiendo y refresca
 * nombre, correo y rol desde PostgreSQL.
 *
 * @returns {Promise<{estado: 'sin-sesion'|'eliminado'|'vigente'}>}
 */
async function verificarUsuarioDeSesion(req) {
  const sesion = req.session;
  if (!sesion || !sesion.user || sesion.user.id === undefined || sesion.user.id === null) {
    return { estado: 'sin-sesion' };
  }

  const user = await authService.findUserById(sesion.user.id);
  if (!user) {
    await destruirSesion(req);
    return { estado: 'eliminado' };
  }

  // Refresca la copia de la sesión con el estado real de la base.
  // eslint-disable-next-line require-atomic-updates -- es una revalidación deliberada tras el await
  req.session.user = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    avatar_url: user.avatar_url ?? '',
    created_at: user.created_at ?? null,
  };

  return { estado: 'vigente', user };
}

// Requiere que haya sesión activa y que la cuenta siga existiendo.
function requireAuth(req, res, next) {
  return Promise.resolve()
    .then(() => verificarUsuarioDeSesion(req))
    .then(({ estado }) => {
      if (estado !== 'vigente') {
        return respuestaSinSesion(res, 'Debes iniciar sesión para acceder');
      }
      return next();
    })
    .catch(next);
}

// Requiere que la cuenta exista y que su rol actual sea administrador.
function requireAdmin(req, res, next) {
  return Promise.resolve()
    .then(() => verificarUsuarioDeSesion(req))
    .then(({ estado }) => {
      if (estado !== 'vigente') {
        return respuestaSinSesion(res, 'Debes iniciar sesión');
      }
      if (req.session.user.role !== 'admin') {
        return res.status(403).json({ error: 'Acceso solo para administradores' });
      }
      return next();
    })
    .catch(next);
}

module.exports = { requireAuth, requireAdmin, verificarUsuarioDeSesion };
