// ============================================================
// config/db.js
// Conexión a PostgreSQL usando pg (node-postgres).
// DATABASE_URL tiene prioridad sobre las variables DB_*.
// ============================================================
const { Pool } = require('pg');
const { config } = require('./env');
const { logger } = require('../lib/logger');

const OPCIONES_COMUNES = {
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
};

const pool = config.databaseUrl
  ? new Pool({ connectionString: config.databaseUrl, ...OPCIONES_COMUNES })
  : new Pool({
      host: config.db.host,
      port: config.db.port,
      user: config.db.user,
      password: config.db.password,
      database: config.db.name,
      ...OPCIONES_COMUNES,
    });

// Si el pool pierde una conexión inactiva, no queremos tumbar el proceso.
pool.on('error', (err) => {
  logger.error({ err }, 'Error inesperado en una conexión del pool de PostgreSQL');
});

module.exports = pool;
