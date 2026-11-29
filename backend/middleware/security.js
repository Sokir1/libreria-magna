// ============================================================
// middleware/security.js
// Cabeceras de seguridad, compresión y parsers base.
//
// La CSP es estricta: el frontend sirve páginas, estilos, fuentes y
// scripts desde el mismo origen, sin CDN ni orígenes externos. La única
// excepción de estilo en línea es la variable CSS que usa el gráfico de
// barras del dashboard; Swagger UI recibe su propia política en
// routes/docsRoutes.js porque necesita scripts en línea.
// ============================================================
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const { config } = require('../config/env');

const directivasCsp = {
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  'script-src-attr': ["'none'"],
  // La UI fija `--valor` en el atributo style del gráfico de barras.
  'style-src': ["'self'", "'unsafe-inline'"],
  'img-src': ["'self'", 'data:'],
  'font-src': ["'self'"],
  'connect-src': ["'self'"],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
  'frame-ancestors': ["'none'"],
  'manifest-src': ["'self'"],
  // Sobre HTTP local, forzar HTTPS rompería el desarrollo.
  'upgrade-insecure-requests': config.isProduction ? [] : null,
};

const helmetMiddleware = helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: directivasCsp,
  },
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'same-origin' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  // HSTS solo tiene sentido cuando la aplicación se sirve por HTTPS.
  ...(config.isProduction ? {} : { strictTransportSecurity: false }),
});

const compressionMiddleware = compression({ threshold: 1024 });

const cookieParserMiddleware = cookieParser();

const bodyParsers = [
  express.json({ limit: '100kb' }),
  express.urlencoded({ extended: true, limit: '100kb' }),
];

function aplicarConfiguracionSegura(app) {
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
}

module.exports = {
  aplicarConfiguracionSegura,
  helmetMiddleware,
  compressionMiddleware,
  cookieParserMiddleware,
  bodyParsers,
};
