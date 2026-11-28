// ============================================================
// server.js
// Punto de entrada: servidor HTTP explícito, arranque con logs y
// apagado ordenado (HTTP + pool de PostgreSQL) con límite de 10 s.
// ============================================================
const http = require('http');

// Validamos la configuración antes de construir la aplicación para no crear una
// sesión en memoria que luego se va a descartar.
let config;
try {
  ({ config } = require('./config/env'));
} catch (error) {
  // La validación de configuración ya trae un mensaje claro en español.
  if (error && error.esErrorDeConfiguracion) {
    process.stderr.write(`\n${error.message}\n\n`);
    process.exit(1);
  }
  throw error;
}

const { logger } = require('./lib/logger');

// En producción no se admite un MemoryStore silencioso.
if (config.isProduction && !config.db.configured) {
  logger.fatal(
    'Producción exige base de datos para persistir sesiones: configurá DATABASE_URL o DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME.',
  );
  process.exit(1);
}

const app = require('./app');
const pool = require('./config/db');

const TIEMPO_MAXIMO_APAGADO_MS = 10_000;

const server = http.createServer(app);
let apagando = false;

function cerrarServidorHttp() {
  return new Promise((resolve, reject) => {
    if (!server.listening) {
      resolve();
      return;
    }

    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });

    // Acelera el cierre de conexiones keep-alive inactivas.
    server.closeIdleConnections?.();
  });
}

async function apagar(senal, codigoSalida) {
  if (apagando) return;
  apagando = true;

  logger.info({ senal }, 'Apagado ordenado iniciado');

  const temporizador = setTimeout(() => {
    logger.error(
      { senal },
      'El apagado superó los 10 segundos; se fuerza la salida',
    );
    process.exit(1);
  }, TIEMPO_MAXIMO_APAGADO_MS);
  temporizador.unref();

  try {
    await cerrarServidorHttp();
    logger.info('Servidor HTTP cerrado');

    await pool.end();
    logger.info('Pool de PostgreSQL cerrado');

    clearTimeout(temporizador);
    logger.info('Apagado completado');
    process.exit(codigoSalida);
  } catch (error) {
    clearTimeout(temporizador);
    logger.error({ err: error }, 'Error durante el apagado');
    process.exit(1);
  }
}

server.on('error', (error) => {
  logger.fatal({ err: error, puerto: config.port }, 'No se pudo iniciar el servidor HTTP');
  process.exit(1);
});

server.listen(config.port, () => {
  logger.info(
    {
      puerto: config.port,
      entorno: config.nodeEnv,
      trustProxy: config.trustProxy,
      sesiones: config.db.configured ? 'postgresql' : 'memory',
    },
    'Librería Magna escuchando',
  );
});

process.on('SIGINT', () => {
  apagar('SIGINT', 0);
});

process.on('SIGTERM', () => {
  apagar('SIGTERM', 0);
});

process.on('unhandledRejection', (motivo) => {
  logger.fatal({ err: motivo }, 'Rechazo de promesa no manejado');
  apagar('unhandledRejection', 1);
});

process.on('uncaughtException', (error) => {
  logger.fatal({ err: error }, 'Excepción no capturada');
  apagar('uncaughtException', 1);
});
