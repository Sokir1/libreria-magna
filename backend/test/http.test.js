const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
process.env.SESSION_SECRET = 'testing-only-secret-with-more-than-32-characters';
const app = require('../app');
const pool = require('../config/db');
let server, base;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});
test('health responde sin base de datos', async () => {
  const res = await fetch(base + '/api/health');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'ok' });
});
test('página y assets se sirven desde el mismo origen', async () => {
  for (const path of ['/', '/css/styles.css', '/js/main.js']) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200);
  }
});
test('API privada rechaza visitantes', async () => {
  const res = await fetch(base + '/api/auth/me');
  assert.equal(res.status, 401);
});
test('registro incompleto se valida sin consultar la base', async () => {
  const res = await fetch(base + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'invalid' }),
  });
  assert.equal(res.status, 400);
});
test('no habilita origen arbitrario con credenciales', async () => {
  const res = await fetch(base + '/api/health', { headers: { Origin: 'https://example.com' } });
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});

test('la CSP es estricta: solo mismo origen y sin CDN heredados', async () => {
  for (const ruta of ['/', '/api/health']) {
    const res = await fetch(base + ruta);
    assert.equal(res.status, 200);
    const csp = res.headers.get('content-security-policy');
    assert.ok(csp, `falta CSP en ${ruta}`);

    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /script-src 'self'(?:;|$)/);
    assert.match(csp, /img-src 'self' data:/);
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.doesNotMatch(
      csp,
      // Hosts completos, delimitados por el inicio/fin de la CSP o por los
      // separadores de la lista de fuentes (espacio o «;»). Así no se marcan
      // como CDN hosts que solo comparten prefijo o sufijo con este dominio.
      /(?:^|[\s;])(?:https?:\/\/)?(?:cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)(?:[:/]|[\s;]|$)/,
      `la CSP no debe permitir CDNs: ${csp}`
    );
    assert.doesNotMatch(csp, /https:/, `la CSP no debe permitir orígenes externos: ${csp}`);
  }
});

test('Swagger UI conserva su CSP propia con inline y responde la especificación', async () => {
  const docs = await fetch(base + '/api/docs/');
  assert.equal(docs.status, 200);

  const csp = docs.headers.get('content-security-policy');
  assert.ok(csp, 'faltan cabeceras de la documentación');
  assert.match(csp, /script-src 'self' 'unsafe-inline'/);
  assert.match(csp, /style-src 'self' 'unsafe-inline'/);
  assert.match(csp, /img-src 'self' data:/);
  assert.doesNotMatch(
    csp,
    // Igual que en la prueba anterior: solo hosts completos, nunca prefijos o
    // sufijos de otros dominios.
    /(?:^|[\s;])(?:https?:\/\/)?(?:cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)(?:[:/]|[\s;]|$)/
  );
  assert.match(await docs.text(), /swagger-ui/i);

  const especificacion = await fetch(base + '/api/docs.json');
  assert.equal(especificacion.status, 200);
  assert.match(especificacion.headers.get('content-type'), /application\/json/);
  assert.match((await especificacion.json()).openapi, /^3\.1/);
});

test('export e import de libros exigen sesión y no tocan la base', async () => {
  const exportacion = await fetch(base + '/api/books/export?format=csv');
  assert.equal(exportacion.status, 401);

  const importacion = await fetch(base + '/api/books/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify([{ title: 'Dune', author: 'Frank Herbert' }]),
  });
  assert.equal(importacion.status, 401);
});
test('el dashboard incluye el resumen de estadísticas y sus paneles', async () => {
  const res = await fetch(base + '/dashboard.html');
  assert.equal(res.status, 200);
  const html = await res.text();
  for (const id of ['stats-container', 'chart-status', 'chart-genres', 'recent-completed']) {
    assert.ok(html.includes(`id="${id}"`), `falta el contenedor ${id}`);
  }
});
test('el panel admin incluye la tabla paginada de libros', async () => {
  const res = await fetch(base + '/admin.html');
  assert.equal(res.status, 200);
  const html = await res.text();
  for (const id of ['admin-books-table', 'admin-libros-busqueda', 'paginacion-libros']) {
    assert.ok(html.includes(`id="${id}"`), `falta el contenedor ${id}`);
  }
});
test('el callback de Google sin credenciales responde 503 en vez de 500', async () => {
  const res = await fetch(base + '/api/auth/google/callback');
  assert.equal(res.status, 503);
  const cuerpo = await res.json();
  assert.match(cuerpo.error, /Google Login no está configurado/);
});
