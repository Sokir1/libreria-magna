// ============================================================
// config/db.js
// Conexión a PostgreSQL usando pg (node-postgres).
// DATABASE_URL tiene prioridad sobre las variables DB_*.
//
// Exporta el Pool original por compatibilidad con el arranque y con
// test/http.test.js (`pool.end()`), y agrega una costura para que las
// pruebas unitarias de servicios inyecten un pool falso:
//   getPool()             devuelve el pool en uso;
//   setPoolForTests(pool) reemplaza el pool (solo pruebas);
//   resetPoolForTests()   restaura el pool original.
// ============================================================
const { Pool } = require('pg');
const { config } = require('./env');
const { logger } = require('../lib/logger');

const OPCIONES_COMUNES = {
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
};

function crearPool() {
  return config.databaseUrl
    ? new Pool({ connectionString: config.databaseUrl, ...OPCIONES_COMUNES })
    : new Pool({
        host: config.db.host,
        port: config.db.port,
        user: config.db.user,
        password: config.db.password,
        database: config.db.name,
        ...OPCIONES_COMUNES,
      });
}

const poolOriginal = crearPool();

// Si el pool pierde una conexión inactiva, no queremos tumbar el proceso.
poolOriginal.on('error', (err) => {
  logger.error({ err }, 'Error inesperado en una conexión del pool de PostgreSQL');
});

let poolActual = poolOriginal;

function getPool() {
  return poolActual;
}

// Las dos funciones siguientes no se usan en producción: existen para que
// la suite unitaria sustituya PostgreSQL por test/helpers/fakePool.js.
function setPoolForTests(poolFalso) {
  poolActual = poolFalso;
}

function resetPoolForTests() {
  poolActual = poolOriginal;
}

module.exports = poolOriginal;
module.exports.getPool = getPool;
module.exports.setPoolForTests = setPoolForTests;
module.exports.resetPoolForTests = resetPoolForTests;
