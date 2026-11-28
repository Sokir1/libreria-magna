// ============================================================
// middleware/csrf.js
// Protección CSRF por double-submit cookie. El token se entrega
// por GET /api/csrf-token y el cliente lo devuelve en la
// cabecera x-csrf-token en cada petición mutante.
// ============================================================
const crypto = require('crypto');
const { doubleCsrf } = require('csrf-csrf');
const { config } = require('../config/env');

// Rutas que nunca exigen token: el propio emisor y el healthcheck.
const RUTAS_EXENTAS = new Set(['/api/csrf-token', '/api/health']);
const PREFIJOS_EXENTOS = ['/api/auth/google/callback'];

function rutaExenta(ruta) {
  return (
    RUTAS_EXENTAS.has(ruta) ||
    PREFIJOS_EXENTOS.some((prefijo) => ruta === prefijo || ruta.startsWith(`${prefijo}/`))
  );
}

// Derivamos una clave propia para CSRF a partir del secreto de sesión.
const secretoCsrf = crypto
  .createHash('sha256')
  .update(`${config.sessionSecret}:csrf-v1`)
  .digest('hex');

const utilidadesCsrf = doubleCsrf({
  getSecret: () => secretoCsrf,
  cookieName: config.csrf.cookieName,
  cookieOptions: {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction,
    path: '/',
  },
  size: 32,
  ignoredMethods: ['GET', 'HEAD', 'OPTIONS'],
  getTokenFromRequest: (req) => req.headers[config.csrf.headerName],
  errorConfig: {
    statusCode: 403,
    message: 'Token CSRF inválido o ausente',
    code: 'EBADCSRFTOKEN',
  },
  skipCsrfProtection: (req) => config.isTest || rutaExenta(req.path),
});

function emitirTokenCsrf(req, res) {
  let csrfToken;

  try {
    csrfToken = utilidadesCsrf.generateToken(req, res);
  } catch (error) {
    // Si la cookie quedó atada a un secreto anterior, se regenera en vez de
    // dejar al cliente bloqueado con un 403 permanente.
    if (error.code !== 'EBADCSRFTOKEN') throw error;
    csrfToken = utilidadesCsrf.generateToken(req, res, true);
  }

  res.set('Cache-Control', 'no-store');
  res.json({ csrfToken });
}

module.exports = {
  emitirTokenCsrf,
  csrfProtection: utilidadesCsrf.doubleCsrfProtection,
};
