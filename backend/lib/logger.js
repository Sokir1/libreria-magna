// ============================================================
// lib/logger.js
// Logger estructurado con pino y logs HTTP con pino-http.
// Redacta cookies, autorización y contraseñas; nunca imprime
// valores sensibles.
// ============================================================
const { randomUUID } = require('crypto');
const pino = require('pino');
const pinoHttp = require('pino-http');
const { config } = require('../config/env');

const RUTAS_SILENCIOSAS = [/^\/api\/health(?:\?|$)/, /^\/(?:css|js|assets)\//];

const opcionesLogger = {
  level: config.logLevel,
  base: { servicio: 'libreria-magna' },
  redact: {
    paths: [
      'req.headers.cookie',
      'req.headers.authorization',
      'req.headers["x-csrf-token"]',
      'res.headers["set-cookie"]',
      'req.body.password',
    ],
    censor: '[REDACTADO]',
  },
};

// pino-pretty es opcional: si no está instalado, se emite JSON.
if (config.isDevelopment) {
  try {
    require.resolve('pino-pretty');
    opcionesLogger.transport = {
      target: 'pino-pretty',
      options: {
        colorize: true,
        translateTime: 'SYS:standard',
        ignore: 'pid,hostname',
      },
    };
  } catch {
    // Sin pino-pretty: JSON estructurado, que también es válido en desarrollo.
  }
}

const logger = pino(opcionesLogger);

const requestLogger = pinoHttp({
  logger,
  genReqId: (_req, res) => {
    const requestId = randomUUID();
    res.setHeader('X-Request-Id', requestId);
    return requestId;
  },
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
  autoLogging: {
    ignore: (req) => RUTAS_SILENCIOSAS.some((patron) => patron.test(req.url || '')),
  },
});

module.exports = { logger, requestLogger };
