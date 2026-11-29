// ============================================================
// test/unit/env.test.js
// Pruebas de config/env.js. Cada caso corre en un proceso hijo
// con una copia aislada del módulo y, cuando hace falta, un .env
// temporal: así no se contamina la suite ni se lee el .env real.
// ============================================================
'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const RUTA_ENV_REAL = path.resolve(__dirname, '..', '..', 'config', 'env.js');
const SECRETO_VALIDO = 'secreto-de-pruebas-con-mas-de-32-caracteres-para-env';
const TEMPORALES = [];

const VARIABLES_DE_ENTORNO = [
  'NODE_ENV',
  'PORT',
  'TRUST_PROXY',
  'LOG_LEVEL',
  'SESSION_SECRET',
  'SESSION_TTL_HORAS',
  'DATABASE_URL',
  'DB_HOST',
  'DB_PORT',
  'DB_USER',
  'DB_PASSWORD',
  'DB_NAME',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'METRICS_TOKEN',
];

after(() => {
  for (const directorio of TEMPORALES) {
    fs.rmSync(directorio, { recursive: true, force: true });
  }
});

/**
 * Crea un directorio temporal con una copia fiel de config/env.js.
 * `contenidoEnv` se escribe como .env del directorio temporal; si se
 * omite, el módulo no encuentra ningún .env.
 */
function crearCopiaAislada(contenidoEnv) {
  const base = fs.mkdtempSync(path.join(__dirname, '..', '.tmp-env-'));
  TEMPORALES.push(base);

  fs.mkdirSync(path.join(base, 'config'));
  fs.copyFileSync(RUTA_ENV_REAL, path.join(base, 'config', 'env.js'));

  if (contenidoEnv !== undefined) {
    fs.writeFileSync(path.join(base, '.env'), contenidoEnv, 'utf8');
  }

  return base;
}

/** Entorno sin las variables del proyecto, más los valores indicados. */
function entornoAislado(extra = {}) {
  const entorno = { ...process.env };

  for (const clave of ['NODE_TEST_CONTEXT', 'NODE_V8_COVERAGE', ...VARIABLES_DE_ENTORNO]) {
    delete entorno[clave];
  }
  for (const [clave, valor] of Object.entries(extra)) {
    if (valor === undefined) delete entorno[clave];
    else entorno[clave] = String(valor);
  }

  return entorno;
}

/**
 * Ejecuta un proceso hijo que importa la copia de env.js y, si la
 * configuración es válida, imprime solo campos no secretos.
 */
function ejecutarConfig(base, extra = {}) {
  const archivo = path.join(base, 'config', 'env.js');
  const codigo = `
    const { config } = require(${JSON.stringify(archivo)});
    process.stdout.write(JSON.stringify({
      nodeEnv: config.nodeEnv,
      port: config.port,
      logLevel: config.logLevel,
      dbHost: config.db.host,
      sessionTtlHoras: config.sessionTtlHoras,
    }));
  `;

  return spawnSync(process.execPath, ['-e', codigo], {
    cwd: base,
    env: entornoAislado(extra),
    encoding: 'utf8',
  });
}

function salidaCompleta(resultado) {
  return `${resultado.stdout || ''}\n${resultado.stderr || ''}`;
}

// ------------------------------------------------------------
// Casos inválidos
// ------------------------------------------------------------
test('env falla con un mensaje claro cuando falta SESSION_SECRET', () => {
  const hijo = ejecutarConfig(crearCopiaAislada());

  assert.notEqual(hijo.status, 0, 'El proceso debía terminar con error');
  assert.match(salidaCompleta(hijo), /Configuración inválida/);
  assert.match(salidaCompleta(hijo), /SESSION_SECRET: es obligatoria/);
  assert.match(salidaCompleta(hijo), /backend\/\.env\.example/);
});

test('env rechaza un SESSION_SECRET corto', () => {
  const secretoCorto = 'corto-SECRETO-de-prueba';
  const hijo = ejecutarConfig(crearCopiaAislada(), {
    SESSION_SECRET: secretoCorto,
  });

  assert.notEqual(hijo.status, 0);
  assert.match(salidaCompleta(hijo), /SESSION_SECRET: debe tener al menos 32 caracteres/);
  assert.ok(
    !salidaCompleta(hijo).includes(secretoCorto),
    'El mensaje de error no debe incluir el valor del secreto'
  );
});

test('env no imprime el secreto al informar otra variable inválida', () => {
  const hijo = ejecutarConfig(crearCopiaAislada(), {
    SESSION_SECRET: SECRETO_VALIDO,
    PORT: '99999',
  });

  assert.notEqual(hijo.status, 0);
  assert.match(salidaCompleta(hijo), /PORT: debe estar entre 1 y 65535/);
  assert.ok(
    !salidaCompleta(hijo).includes(SECRETO_VALIDO),
    'El reporte de configuración no debe filtrar SESSION_SECRET'
  );
});

test('env exige GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET juntas', () => {
  const hijo = ejecutarConfig(crearCopiaAislada(), {
    SESSION_SECRET: SECRETO_VALIDO,
    GOOGLE_CLIENT_ID: 'cliente-demo.apps.googleusercontent.com',
  });

  assert.notEqual(hijo.status, 0);
  assert.match(salidaCompleta(hijo), /GOOGLE_CLIENT_SECRET/);
  assert.match(salidaCompleta(hijo), /deben configurarse juntas \(ambas o ninguna\)/);
});

// ------------------------------------------------------------
// Casos válidos
// ------------------------------------------------------------
test('env acepta un .env válido y aplica sus valores', () => {
  const contenido = [
    'NODE_ENV=development',
    'PORT=4321',
    'LOG_LEVEL=warn',
    'SESSION_TTL_HORAS=12',
    'SESSION_SECRET=' + SECRETO_VALIDO,
    'DB_HOST=db.interno',
    'DB_NAME=libreria_pruebas',
    'DB_USER=pruebas',
    'DB_PASSWORD=clave-falsa',
    '',
  ].join('\n');

  const hijo = ejecutarConfig(crearCopiaAislada(contenido));

  assert.equal(hijo.status, 0, `La configuración válida falló: ${hijo.stderr}`);
  assert.deepEqual(JSON.parse(hijo.stdout), {
    nodeEnv: 'development',
    port: 4321,
    logLevel: 'warn',
    dbHost: 'db.interno',
    sessionTtlHoras: 12,
  });
  assert.ok(!salidaCompleta(hijo).includes(SECRETO_VALIDO));
  assert.ok(!salidaCompleta(hijo).includes('clave-falsa'));
});

test('env acepta variables válidas del proceso sin archivo .env', () => {
  const hijo = ejecutarConfig(crearCopiaAislada(), {
    NODE_ENV: 'test',
    SESSION_SECRET: SECRETO_VALIDO,
    PORT: '3001',
  });

  assert.equal(hijo.status, 0, `La configuración válida falló: ${hijo.stderr}`);
  const configuracion = JSON.parse(hijo.stdout);

  assert.equal(configuracion.nodeEnv, 'test');
  assert.equal(configuracion.port, 3001);
  assert.equal(configuracion.logLevel, 'silent');
});
