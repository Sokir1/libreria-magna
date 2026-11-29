// ============================================================
// test/unit/opsRoutes.test.js
// Pruebas de /api/ready y /api/metrics contra un pool falso y un
// servidor Express mínimo. No se abre ninguna conexión real.
// ============================================================
'use strict';

// config/env.js exige SESSION_SECRET y opsRoutes lee METRICS_TOKEN.
process.env.SESSION_SECRET = 'secreto-de-pruebas-de-ops-con-mas-de-32-caracteres';
process.env.METRICS_TOKEN = 'token-de-metricas-de-pruebas';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { crearFakePool } = require('../helpers/fakePool');
const db = require('../../config/db');
const { config } = require('../../config/env');
const {
  middlewareDeMetricas,
  renderizarMetricas,
  reiniciarMetricasParaPruebas,
} = require('../../lib/metrics');
const opsRoutes = require('../../routes/opsRoutes');

let pool;

beforeEach(() => {
  pool = crearFakePool();
  db.setPoolForTests(pool);
  reiniciarMetricasParaPruebas();
});

afterEach(() => {
  db.resetPoolForTests();
});

function crearApp({ rol = 'admin', conMetricas = true } = {}) {
  const app = express();

  if (conMetricas) app.use(middlewareDeMetricas);

  // Sustituye a express-session: las rutas operativas solo miran req.session.user.
  app.use((req, _res, next) => {
    req.session = { user: rol ? { id: 1, role: rol } : undefined };
    next();
  });

  app.use('/api', opsRoutes);
  return app;
}

function escuchar(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      resolve({ server, base: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

function cerrar(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

async function conServidor(opciones, prueba) {
  const { server, base } = await escuchar(crearApp(opciones));

  try {
    return await prueba(base);
  } finally {
    await cerrar(server);
  }
}

// ------------------------------------------------------------
// Readiness
// ------------------------------------------------------------
test('/api/ready responde 200 y ejecuta SELECT 1', async () => {
  pool.setNextResult([{ ok: 1 }]);

  await conServidor({}, async (base) => {
    const respuesta = await fetch(`${base}/api/ready`);

    assert.equal(respuesta.status, 200);
    assert.deepEqual(await respuesta.json(), { status: 'ready', database: 'up' });
    assert.equal(pool.llamadas.length, 1);
    assert.equal(pool.llamadas[0].sql, 'SELECT 1');
  });
});

test('/api/ready responde 503 cuando PostgreSQL falla', async () => {
  pool.setQueryHandler(async () => {
    throw new Error('sin conexión a PostgreSQL');
  });

  await conServidor({}, async (base) => {
    const respuesta = await fetch(`${base}/api/ready`);

    assert.equal(respuesta.status, 503);
    assert.deepEqual(await respuesta.json(), { status: 'not_ready', database: 'down' });
  });
});

// ------------------------------------------------------------
// Autorización de métricas
// ------------------------------------------------------------
test('/api/metrics exige sesión ADMIN o token válido', async () => {
  assert.equal(config.metricsToken, 'token-de-metricas-de-pruebas');

  await conServidor({ rol: null }, async (base) => {
    const sinCredenciales = await fetch(`${base}/api/metrics`);
    assert.equal(sinCredenciales.status, 401);
    assert.match(sinCredenciales.headers.get('www-authenticate') || '', /^Bearer /);

    const tokenInvalido = await fetch(`${base}/api/metrics`, {
      headers: { authorization: 'Bearer token-incorrecto' },
    });
    assert.equal(tokenInvalido.status, 401);
  });

  await conServidor({ rol: 'user' }, async (base) => {
    // La sesión se revalida contra users antes de decidir el rol.
    pool.setNextResult([{ id: 1, name: 'Lector', email: 'lector@example.com', role: 'user' }]);
    const respuesta = await fetch(`${base}/api/metrics`);
    assert.equal(respuesta.status, 403);
    assert.deepEqual(await respuesta.json(), { error: 'Acceso solo para administradores' });
  });
});

test('/api/metrics rechaza una sesión admin degradada sin volver a iniciar sesión', async () => {
  await conServidor({ rol: 'admin' }, async (base) => {
    // La cookie dice admin, pero la fila actual ya es de rol user.
    pool.setNextResult([{ id: 1, name: 'Ex admin', email: 'ex@example.com', role: 'user' }]);

    const respuesta = await fetch(`${base}/api/metrics`);

    assert.equal(respuesta.status, 403);
    assert.deepEqual(await respuesta.json(), { error: 'Acceso solo para administradores' });
    assert.equal(pool.llamadas.length, 1, 'la revalidación debe consultar users una vez');
    assert.match(pool.llamadas[0].sql, /FROM users\b/);
  });
});

test('/api/metrics acepta el token configurado sin sesión', async () => {
  await conServidor({ rol: null }, async (base) => {
    const porAuthorization = await fetch(`${base}/api/metrics`, {
      headers: { authorization: `Bearer ${config.metricsToken}` },
    });
    assert.equal(porAuthorization.status, 200);
    assert.match(porAuthorization.headers.get('content-type') || '', /^text\/plain/);
    assert.equal(porAuthorization.headers.get('cache-control'), 'no-store');

    const cuerpo = await porAuthorization.text();
    assert.match(cuerpo, /# TYPE process_uptime_seconds gauge/);
    assert.match(cuerpo, /process_resident_memory_bytes \d+/);
    assert.match(cuerpo, /# TYPE http_requests_total counter/);
    assert.match(cuerpo, /# TYPE http_request_duration_seconds histogram/);

    const porCabecera = await fetch(`${base}/api/metrics`, {
      headers: { 'x-metrics-token': config.metricsToken },
    });
    assert.equal(porCabecera.status, 200);
  });
});

test('/api/metrics acepta una sesión de administrador', async () => {
  await conServidor({ rol: 'admin' }, async (base) => {
    pool.setNextResult([{ id: 1, name: 'Administradora', email: 'admin@example.com', role: 'admin' }]);

    const respuesta = await fetch(`${base}/api/metrics`);

    assert.equal(respuesta.status, 200);
    assert.match(await respuesta.text(), /process_uptime_seconds \d+\.\d{3}/);
    assert.equal(pool.llamadas.length, 1, 'la revalidación debe consultar users una vez');
  });
});

// ------------------------------------------------------------
// Contenido de las métricas
// ------------------------------------------------------------
test('las métricas agrupan peticiones por ruta, método y estado', async () => {
  let llamadas = 0;
  pool.setQueryHandler(async () => {
    llamadas += 1;
    if (llamadas === 1) return { rows: [{ ok: 1 }], rowCount: 1 };
    throw new Error('caída simulada');
  });

  await conServidor({ rol: null }, async (base) => {
    const primera = await fetch(`${base}/api/ready`);
    assert.equal(primera.status, 200);

    const segunda = await fetch(`${base}/api/ready`);
    assert.equal(segunda.status, 503);

    // Un 404 sin ruta no debe crear una serie con la URL concreta.
    await fetch(`${base}/api/no-existe`);

    // Con token no hay revalidación de sesión: el handler del pool solo
    // responde a los dos readiness y la métrica no altera el contador.
    const respuesta = await fetch(`${base}/api/metrics`, {
      headers: { 'x-metrics-token': config.metricsToken },
    });
    const cuerpo = await respuesta.text();

    assert.match(cuerpo, /http_requests_total\{method="GET",route="\/api\/ready",status="200"\} 1/);
    assert.match(cuerpo, /http_requests_total\{method="GET",route="\/api\/ready",status="503"\} 1/);
    assert.match(cuerpo, /http_requests_total\{method="GET",route="unmatched",status="404"\} 1/);
    assert.match(
      cuerpo,
      /http_request_duration_seconds_bucket\{method="GET",route="\/api\/ready",status="200",le="\+Inf"\} 1/
    );
    assert.match(
      cuerpo,
      /http_request_duration_seconds_sum\{method="GET",route="\/api\/ready",status="200"\} \d+/
    );
    assert.match(
      cuerpo,
      /http_request_duration_seconds_count\{method="GET",route="\/api\/ready",status="503"\} 1/
    );
  });
});

test('reiniciarMetricasParaPruebas limpia contadores e histogramas', () => {
  reiniciarMetricasParaPruebas();
  const cuerpo = renderizarMetricas();

  assert.match(cuerpo, /process_uptime_seconds/);
  assert.doesNotMatch(cuerpo, /http_requests_total\{/);
  assert.doesNotMatch(cuerpo, /http_request_duration_seconds_bucket\{/);
});
