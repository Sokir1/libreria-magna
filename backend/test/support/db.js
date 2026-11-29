// ============================================================
// test/support/db.js
// Base PostgreSQL real para las pruebas de integración.
//
// Contrato:
//   - Usa TEST_DATABASE_URL. Si no está definida, las suites se
//     saltan con un mensaje claro y `npm test` sigue en verde.
//   - Aplica database/database.sql y database/migrations/*.sql una
//     sola vez por base: huella SHA-256 en `integracion_esquema` y
//     advisory lock para que los archivos de `node --test` (que
//     corren en paralelo) no hagan DDL a la vez.
//   - limpiar() deja la base vacía entre tests.
//   - crearUsuario() inserta directo por SQL con bcrypt.
//
// IMPORTANTE: importar este módulo ANTES que `../../app`. La app
// lee DATABASE_URL al cargarse, por lo que aquí la alineamos con
// TEST_DATABASE_URL para que el pool apunte a la misma base.
// ============================================================
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { Client, Pool } = require('pg');
const bcrypt = require('bcrypt');

const URL_PRUEBAS = (process.env.TEST_DATABASE_URL || '').trim();
const disponible = URL_PRUEBAS !== '';
const motivoSkip = disponible
  ? false
  : 'TEST_DATABASE_URL no está definida: las pruebas de integración se omiten. Seguí docs/PRUEBAS-INTEGRACION.md para levantar PostgreSQL.';

// La suite se ejecuta siempre con la configuración de pruebas, incluso
// si alguien corre el archivo directamente sin `node --test`.
process.env.NODE_ENV = 'test';

// config/db.js solo conoce DATABASE_URL y DB_*; alineamos la app con la
// base de pruebas para no tocar nunca la base de desarrollo.
if (disponible) {
  process.env.DATABASE_URL = URL_PRUEBAS;
}

// La app exige >= 32 caracteres. El valor es fijo y exclusivo de pruebas.
if (!process.env.SESSION_SECRET) {
  process.env.SESSION_SECRET = 'integracion-libreria-magna-secreto-solo-para-tests';
}

const RAIZ_BACKEND = path.resolve(__dirname, '..', '..');
const RUTA_ESQUEMA = path.join(RAIZ_BACKEND, 'database', 'database.sql');
const RUTA_MIGRACIONES = path.join(RAIZ_BACKEND, 'database', 'migrations');

// Clave estable del advisory lock que serializa las suites: mientras un
// archivo de test corre, ningún otro trunca la base. Se libera con la
// conexión (o al terminar el proceso).
const CLAVE_BLOQUEO_SUITE = 7_285_401;

const SALT_ROUNDS = 10;
const PASSWORD_POR_DEFECTO = 'ClaveSegura123';

let pool = null;
let clienteDeBloqueo = null;

/** Pool propio de la suite; la app crea el suyo con la misma URL. */
function obtenerPool() {
  if (!disponible) {
    throw new Error('TEST_DATABASE_URL no está definida.');
  }
  if (!pool) {
    pool = new Pool({
      connectionString: URL_PRUEBAS,
      max: 5,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
    });
  }
  return pool;
}

/** Ejecuta SQL con parámetros contra la base de pruebas. */
function consulta(texto, valores) {
  return obtenerPool().query(texto, valores);
}

async function leerArchivosSql() {
  const archivos = [{ nombre: 'database.sql', sql: await fs.readFile(RUTA_ESQUEMA, 'utf8') }];

  const migraciones = (await fs.readdir(RUTA_MIGRACIONES))
    .filter((archivo) => archivo.endsWith('.sql'))
    .sort();

  for (const archivo of migraciones) {
    archivos.push({
      nombre: `migrations/${archivo}`,
      sql: await fs.readFile(path.join(RUTA_MIGRACIONES, archivo), 'utf8'),
    });
  }

  return archivos;
}

async function aplicarEsquema(cliente) {
  const archivos = await leerArchivosSql();

  // Huella del esquema: si otro proceso de `node --test` ya lo aplicó,
  // esta suite no repite DDL (los archivos son idempotentes, pero cada
  // segundo cuenta en CI). La tabla centinela vive solo en la base de
  // pruebas.
  const huella = crypto
    .createHash('sha256')
    .update(archivos.map((archivo) => `${archivo.nombre}\n${archivo.sql}`).join('\n'))
    .digest('hex');

  await cliente.query(
    `CREATE TABLE IF NOT EXISTS integracion_esquema (
       id integer PRIMARY KEY,
       huella text NOT NULL,
       aplicado_en timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
     )`
  );

  const { rows } = await cliente.query('SELECT huella FROM integracion_esquema WHERE id = 1');
  if (rows[0] && rows[0].huella === huella) {
    return false;
  }

  for (const archivo of archivos) {
    await cliente.query(archivo.sql);
  }

  await cliente.query(
    `INSERT INTO integracion_esquema (id, huella)
     VALUES (1, $1)
     ON CONFLICT (id) DO UPDATE SET huella = EXCLUDED.huella, aplicado_en = CURRENT_TIMESTAMP`,
    [huella]
  );

  return true;
}

/**
 * Prepara la suite: toma el advisory lock, aplica esquema y migraciones.
 * Debe llamarse una vez en `before`.
 * @returns {Promise<boolean>} false si la suite se salta por falta de URL.
 */
async function prepararSuite() {
  if (!disponible) return false;
  if (clienteDeBloqueo) return true;

  const cliente = new Client({
    connectionString: URL_PRUEBAS,
    connectionTimeoutMillis: 10_000,
  });

  try {
    await cliente.connect();
  } catch (error) {
    throw new Error(
      `No se pudo conectar a TEST_DATABASE_URL: ${error.message}. ¿Levantaste el PostgreSQL de pruebas? Ver docs/PRUEBAS-INTEGRACION.md.`
    );
  }

  try {
    await cliente.query('SELECT pg_advisory_lock($1)', [CLAVE_BLOQUEO_SUITE]);
    await aplicarEsquema(cliente);
  } catch (error) {
    await cliente.end().catch(() => {});
    throw error;
  }

  clienteDeBloqueo = cliente;
  return true;
}

/** Vacía las tablas y reinicia las secuencias entre tests. */
async function limpiar() {
  if (!disponible) return;

  await consulta('TRUNCATE TABLE audit_logs, books, users RESTART IDENTITY CASCADE');

  // connect-pg-simple crea `session` cuando la app corre con la config
  // real (security.test.js). Limpiarla evita arrastrar sesiones viejas.
  const { rows } = await consulta("SELECT to_regclass('public.session') AS tabla");
  if (rows[0] && rows[0].tabla) {
    await consulta('TRUNCATE TABLE session');
  }
}

/**
 * Crea un usuario directo por SQL, con el hash bcrypt que espera la app.
 * Evita depender del registro HTTP para preparar escenarios.
 */
async function crearUsuario({
  email,
  password = PASSWORD_POR_DEFECTO,
  role = 'user',
  name = 'Usuario de prueba',
} = {}) {
  if (!email) throw new Error('crearUsuario requiere un email.');

  const hash = await bcrypt.hash(password, SALT_ROUNDS);
  const correo = email.trim().toLowerCase();
  const { rows } = await obtenerPool().query(
    `INSERT INTO users (name, email, password, role)
     VALUES ($1, $2, $3, $4)
     RETURNING id, name, email, role, avatar_url, created_at`,
    [name, correo, hash, role]
  );

  return rows[0];
}

/** Email único por test para no chocar con la restricción UNIQUE. */
function emailUnico(prefijo = 'usuario') {
  return `${prefijo}.${Date.now()}.${crypto.randomUUID().slice(0, 8)}@example.com`;
}

/** Libera el advisory lock y cierra los pools propios. */
async function cerrarBase() {
  if (clienteDeBloqueo) {
    const cliente = clienteDeBloqueo;
    clienteDeBloqueo = null;
    await cliente.query('SELECT pg_advisory_unlock($1)', [CLAVE_BLOQUEO_SUITE]).catch(() => {});
    await cliente.end().catch(() => {});
  }

  if (pool) {
    const actual = pool;
    pool = null;
    await actual.end().catch(() => {});
  }
}

module.exports = {
  disponible,
  motivoSkip,
  passwordPorDefecto: PASSWORD_POR_DEFECTO,
  urlPruebas: URL_PRUEBAS,
  prepararSuite,
  limpiar,
  crearUsuario,
  emailUnico,
  consulta,
  cerrarBase,
};
