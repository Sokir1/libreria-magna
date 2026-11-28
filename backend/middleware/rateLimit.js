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
  login:
    'Demasiados intentos de inicio de sesión fallidos. Esperá 15 minutos antes de volver a intentar.',
  register:
    'Demasiados registros desde esta dirección. Esperá una hora antes de volver a intentar.',
  books:
    'Demasiadas operaciones sobre libros. Esperá unos minutos antes de volver a intentar.',
};

function crearLimitador({ ventanaMs, maximo, mensaje, metodos, skipSuccessfulRequests }) {
  return rateLimit({
    windowMs: ventanaMs,
    limit: maximo,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: Boolean(skipSuccessfulRequests),
    skip: (req) =>
      config.isTest || (metodos ? !metodos.includes(req.method.toUpperCase()) : false),
    handler: (req, res) =>
      res.status(429).json({ error: mensaje, requestId: req.id || null }),
  });
}

const globalLimiter = crearLimitador({
  ventanaMs: QUINCE_MINUTOS,
  maximo: 300,
  mensaje: MENSAJES.global,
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

module.exports = { globalLimiter, loginLimiter, registerLimiter, writeLimiter };
