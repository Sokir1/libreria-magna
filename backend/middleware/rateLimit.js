// ============================================================
// middleware/rateLimit.js
// Límites de peticiones por IP. Los mensajes son en español y
// en NODE_ENV=test los límites quedan desactivados para no
// interferir con la suite.
// ============================================================
const rateLimit = require('express-rate-limit');
const { config } = require('../config/env');

const QUINCE_MINUTOS = 15 * 60 * 1000;
const UNA_HORA = 60 * 60 * 1000;

const MENSAJES = {
  global: 'Demasiadas solicitudes desde esta dirección. Esperá unos minutos e intentá de nuevo.',
  login: 'Demasiados intentos de inicio de sesión fallidos. Esperá 15 minutos antes de volver a intentar.',
  register: 'Demasiados registros desde esta dirección. Esperá una hora antes de volver a intentar.',
  books: 'Demasiadas operaciones sobre libros. Esperá unos minutos antes de volver a intentar.',
};

// Peticiones que no consumen el cupo global: páginas, estáticos del frontend
// y portadas del catálogo (una sola vista de catálogo pide ~8 portadas). Se
// compara siempre contra req.path, que no incluye la query: `/api/books?x=.html`
// no debe colarse por un `endsWith`.
function sinCupoGlobal(req) {
  if (req.method !== 'GET') return false;
  return (
    req.path === '/' ||
    req.path.endsWith('.html') ||
    /^\/(css|js|assets)\//.test(req.path) ||
    /^\/api\/books\/\d+\/cover$/.test(req.path)
  );
}

// Compone en OR las razones para saltear un limitador: entorno de pruebas,
// método fuera del alcance y predicado adicional. `esEntornoDePruebas` es un
// parámetro (y no un `config.isTest` leído en el skip) para poder probar la
// composición con los límites realmente activos.
function skipDeLimitador({ metodos, skipAdicional, esEntornoDePruebas = config.isTest } = {}) {
  return (req) =>
    esEntornoDePruebas ||
    (metodos ? !metodos.includes(req.method.toUpperCase()) : false) ||
    (skipAdicional ? skipAdicional(req) : false);
}

function crearLimitador({
  ventanaMs,
  maximo,
  mensaje,
  metodos,
  skipAdicional,
  skipSuccessfulRequests,
}) {
  return rateLimit({
    windowMs: ventanaMs,
    limit: maximo,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: Boolean(skipSuccessfulRequests),
    skip: skipDeLimitador({ metodos, skipAdicional }),
    handler: (req, res) => res.status(429).json({ error: mensaje, requestId: req.id || null }),
  });
}

const globalLimiter = crearLimitador({
  ventanaMs: QUINCE_MINUTOS,
  maximo: 300,
  mensaje: MENSAJES.global,
  skipAdicional: sinCupoGlobal,
});

const loginLimiter = crearLimitador({
  ventanaMs: QUINCE_MINUTOS,
  maximo: 5,
  mensaje: MENSAJES.login,
  metodos: ['POST'],
  skipSuccessfulRequests: true,
});

const registerLimiter = crearLimitador({
  ventanaMs: UNA_HORA,
  maximo: 10,
  mensaje: MENSAJES.register,
  metodos: ['POST'],
});

const writeLimiter = crearLimitador({
  ventanaMs: QUINCE_MINUTOS,
  maximo: 60,
  mensaje: MENSAJES.books,
  metodos: ['POST', 'PUT', 'DELETE'],
});

module.exports = {
  globalLimiter,
  loginLimiter,
  registerLimiter,
  writeLimiter,
  sinCupoGlobal,
  skipDeLimitador,
};
