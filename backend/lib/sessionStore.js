// ============================================================
// lib/sessionStore.js
// Almacén de sesiones: PostgreSQL en cuanto hay base configurada
// y MemoryStore solo como respaldo de desarrollo o pruebas, con
// aviso explícito.
// ============================================================
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const { config } = require('../config/env');
const pool = require('../config/db');
const { logger } = require('./logger');

const TIEMPO_PODA_SEGUNDOS = 15 * 60;

function crearAlmacen() {
  // PostgreSQL siempre que haya base configurada, también en NODE_ENV=test.
  // Si las pruebas de integración cayeran a MemoryStore, `revokeSessions()`
  // (DELETE FROM session) no tendría nada que borrar y la suite validaría un
  // comportamiento que no es el de producción.
  if (config.db.configured) {
    logger.info({ almacen: 'postgresql', tabla: 'session' }, 'Sesiones persistidas en PostgreSQL');

    return new PgSession({
      pool,
      tableName: 'session',
      createTableIfMissing: true,
      pruneSessionInterval: TIEMPO_PODA_SEGUNDOS,
      errorLog: (err) => logger.error({ err }, 'Error en el almacén de sesiones'),
    });
  }

  logger.warn(
    { entorno: config.nodeEnv },
    'Sesiones en MemoryStore: no sobreviven a un reinicio y no son aptas para producción. Configurá DATABASE_URL o DB_HOST/DB_NAME/DB_USER para usar PostgreSQL.'
  );

  // MemoryStore explícito: es una caída consciente, no un descuido. En
  // producción server.js impide arrancar sin base configurada.
  return new session.MemoryStore();
}

function construirMiddlewareSesion() {
  return session({
    name: config.sessionCookieName,
    secret: config.sessionSecret,
    store: crearAlmacen(),
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.isProduction,
      maxAge: config.sessionTtlMs,
      path: '/',
    },
  });
}

module.exports = { construirMiddlewareSesion };
