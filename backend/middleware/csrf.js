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
const secretoCsrf = crypto.createHash('sha256').update(`${config.sessionSecret}:csrf-v1`).digest('hex');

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

const METODOS_SEGUROS = new Set(['GET', 'HEAD', 'OPTIONS']);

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

  // Defensa en profundidad: además del double-submit de csrf-csrf, el token
  // queda atado a la sesión autenticada para que el guard compare cabecera y
  // sesión. Los anónimos no lo persisten: el double-submit firmado ya los
  // cubre y escribir `req.session` con `saveUninitialized: false` crea una
  // fila por GET anónimo. Si la sesión no tiene token (por ejemplo, tras
  // regenerarla al iniciar sesión), csrf-csrf sigue validando la cookie.
  if (req.session && req.session.user) req.session.csrfToken = csrfToken;
  // Una sesión anónima creada por versiones anteriores conserva el token
  // viejo. Si además perdió la cookie `lm.csrf`, el guard compararía contra
  // ese valor y el login respondería 403; se limpia el heredado.
  else if (req.session) delete req.session.csrfToken;

  res.set('Cache-Control', 'no-store');
  res.json({ csrfToken });
}

function tokensIguales(recibido, esperado) {
  if (typeof recibido !== 'string' || typeof esperado !== 'string') return false;
  const bufA = Buffer.from(recibido, 'utf8');
  const bufB = Buffer.from(esperado, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Guard CSRF global. La comparación explícita entre la cabecera y el token
 * de la sesión complementa a csrf-csrf y deja el chequeo de doble envío a la
 * vista del análisis estático; la validación criptográfica de la cookie la
 * sigue haciendo la librería.
 */
function csrfProtection(req, res, next) {
  const requiereToken = !config.isTest && !rutaExenta(req.path) && !METODOS_SEGUROS.has(req.method);

  // 'x-csrf-token' replica config.csrf.headerName (fijo en config/env.js).
  if (
    requiereToken &&
    req.session &&
    req.session.csrfToken !== undefined &&
    !tokensIguales(req.headers['x-csrf-token'], req.session.csrfToken)
  ) {
    const error = new Error('Token CSRF inválido o ausente');
    error.status = 403;
    error.code = 'EBADCSRFTOKEN';
    return next(error);
  }

  return utilidadesCsrf.doubleCsrfProtection(req, res, next);
}

module.exports = {
  emitirTokenCsrf,
  csrfProtection,
};
