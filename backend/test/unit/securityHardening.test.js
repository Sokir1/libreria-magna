// ============================================================
// test/unit/securityHardening.test.js
// Pruebas de endurecimiento OWASP sobre la API HTTP real (app.js)
// sin PostgreSQL: cada consulta se intercepta con test/helpers/fakePool.js.
//
// Cubre:
//   1. Inyección SQL en búsqueda, filtros y orden: los esquemas zod
//      rechazan las listas cerradas y los valores libres viajan como
//      parámetros ($n), nunca concatenados.
//   2. Asignación masiva: role, id y user_id del cuerpo no escalan
//      privilegios ni cambian la propiedad de los recursos.
//   3. Contaminación de prototipos (__proto__, constructor) y cuerpos
//      JSON que superan el límite de 100 KB.
//   4. Cabeceras de seguridad: X-Powered-By ausente y Helmet activo.
// ============================================================
'use strict';

// config/env.js exige SESSION_SECRET al importarse (vía config/db.js).
process.env.SESSION_SECRET = 'secreto-de-pruebas-unitarias-con-mas-de-32-caracteres';

const { test, beforeEach, afterEach, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const request = require('supertest');

const app = require('../../app');
const db = require('../../config/db');
const authService = require('../../services/authService');
const { crearFakePool } = require('../helpers/fakePool');

const CLAVE = 'ClaveSegura123';
// Coste mínimo: este hash solo debe verificar durante las pruebas.
const HASH = bcrypt.hashSync(CLAVE, 4);

const USUARIO = {
  id: 7,
  name: 'Lectora',
  email: 'lectora@example.com',
  role: 'user',
  avatar_url: '',
  created_at: '2024-01-01T00:00:00.000Z',
};

const ADMIN = {
  id: 1,
  name: 'Administradora',
  email: 'admin@example.com',
  role: 'admin',
  avatar_url: '',
  created_at: '2024-01-01T00:00:00.000Z',
};

// requireAuth/requireAdmin revalidan la cuenta contra PostgreSQL en cada
// petición protegida (ADR 0007). Esta suite sustituye el pool entero, así que
// resuelve esa revalidación con los dos usuarios de prueba en lugar de encolar
// una consulta antes de cada petición. La consulta real a `users` se cubre en
// middleware.test.js y en sessionSecurity.test.js; aquí el foco es la
// inyección SQL y la asignación masiva.
const USUARIOS_POR_ID = new Map([
  [USUARIO.id, USUARIO],
  [ADMIN.id, ADMIN],
]);
authService.findUserById = async (id) => USUARIOS_POR_ID.get(Number(id)) || null;

let pool;
let agente;

beforeEach(() => {
  pool = crearFakePool();
  db.setPoolForTests(pool);
  agente = request.agent(app);
});

afterEach(() => {
  db.resetPoolForTests();
});

after(async () => {
  // La app crea el pool real al importarse; sin conexiones abiertas, cerrarlo
  // deja limpio el proceso de pruebas.
  await db.end();
});

// ------------------------------------------------------------
// Utilidades
// ------------------------------------------------------------
/** Autentica al agente con el pool falso y limpia el historial de consultas. */
async function iniciarSesion(usuario = USUARIO) {
  pool.setNextResult([{ ...usuario, password: HASH }]);

  const respuesta = await agente.post('/api/auth/login').send({ email: usuario.email, password: CLAVE });

  assert.equal(respuesta.status, 200, `El login de prueba falló: ${JSON.stringify(respuesta.body)}`);
  pool.reset();
  return respuesta;
}

/** Envía JSON crudo para poder incluir claves como __proto__ sin perderlas. */
function enviarJsonCrudo(metodo, ruta, cuerpo) {
  return agente[metodo](ruta).set('Content-Type', 'application/json').send(cuerpo);
}

/** Comprueba que ningún payload anterior contaminó Object.prototype. */
function exigirPrototipoLimpio() {
  for (const clave of ['isAdmin', 'role', 'user_id', 'userId', 'polluted']) {
    assert.equal(Object.prototype[clave], undefined, `Object.prototype.${clave} quedó contaminado`);
    assert.equal({}[clave], undefined, `Un objeto común heredó ${clave}`);
  }
}

// ------------------------------------------------------------
// 1. Inyección SQL en búsqueda, filtros y orden
// ------------------------------------------------------------
test('el listado rechaza payloads de inyección en sort, order y status antes de consultar', async () => {
  await iniciarSesion();

  const casos = [
    { parametro: 'sort', valor: "' OR '1'='1" },
    { parametro: 'sort', valor: 'title; DROP TABLE books;--' },
    { parametro: 'sort', valor: 'title) UNION SELECT password FROM users --' },
    { parametro: 'sort', valor: '__proto__' },
    { parametro: 'sort', valor: 'constructor' },
    { parametro: 'order', valor: 'asc; DROP TABLE users;--' },
    { parametro: 'status', valor: "' OR '1'='1" },
    { parametro: 'status', valor: 'leido; DROP TABLE books;--' },
  ];

  for (const caso of casos) {
    const respuesta = await agente.get('/api/books').query({ [caso.parametro]: caso.valor });

    assert.equal(respuesta.status, 400, `${caso.parametro}=${caso.valor} debería rechazarse con 400`);
    assert.equal(respuesta.body.error, 'Datos inválidos');
    assert.ok(
      respuesta.body.detalles.some((detalle) => detalle.campo === caso.parametro),
      `La respuesta no señala el campo ${caso.parametro}: ${JSON.stringify(respuesta.body)}`
    );
  }

  assert.equal(pool.llamadas.length, 0, 'Una entrada rechazada nunca debe llegar a la base');
});

test('la búsqueda envía q como parámetro y nunca concatena el payload en el SQL', async () => {
  await iniciarSesion();

  const payloads = ["' OR '1'='1", "'; DROP TABLE users;--", "' UNION SELECT password FROM users --"];

  for (const payload of payloads) {
    pool.reset();
    pool.setNextResult([{ total: 0 }]);
    pool.setNextResult([]);

    const respuesta = await agente
      .get('/api/books/search')
      .query({ q: payload, sort: 'title', order: 'asc' });

    assert.equal(respuesta.status, 200, `${payload} debería tratarse como texto`);
    assert.equal(pool.llamadas.length, 2);

    const [consultaTotal, consultaFilas] = pool.llamadas;

    for (const consulta of [consultaTotal, consultaFilas]) {
      assert.ok(consulta.sql.includes("ILIKE $2 ESCAPE '\\'"), 'La búsqueda debe ir parametrizada');
      assert.ok(!consulta.sql.includes(payload), 'El payload no debe aparecer en el SQL');
    }

    assert.deepEqual(consultaTotal.params, [USUARIO.id, `%${payload}%`]);
    assert.deepEqual(consultaFilas.params, [USUARIO.id, `%${payload}%`, 20, 0]);
    assert.match(consultaFilas.sql, /ORDER BY b\.title ASC, b\.id ASC/);
  }
});

test('el panel de usuarios parametriza q y rechaza un role inyectado', async () => {
  await iniciarSesion(ADMIN);

  const payload = "' OR '1'='1";
  pool.setNextResult([{ total: 0 }]);
  pool.setNextResult([]);

  const listado = await agente.get('/api/users').query({ q: payload, role: 'admin' });

  assert.equal(listado.status, 200);
  assert.equal(pool.llamadas.length, 2);

  const [consultaTotal, consultaFilas] = pool.llamadas;
  assert.ok(consultaTotal.sql.includes("u.name ILIKE $2 ESCAPE '\\'"));
  assert.ok(!consultaTotal.sql.includes(payload));
  assert.deepEqual(consultaTotal.params, ['admin', `%${payload}%`]);
  assert.deepEqual(consultaFilas.params, ['admin', `%${payload}%`, 20, 0]);

  const rechazado = await agente.get('/api/users').query({ role: payload });

  assert.equal(rechazado.status, 400);
  assert.ok(rechazado.body.detalles.some((detalle) => detalle.campo === 'role'));
  assert.equal(pool.llamadas.length, 2, 'El role inválido no debe llegar a la base');
});

// ------------------------------------------------------------
// 2. Asignación masiva: role, id y user_id
// ------------------------------------------------------------
test('el registro ignora role, id y user_id aunque lleguen en el cuerpo', async () => {
  const crudo = [
    '{"name":"Ada Lovelace","email":"ada@example.com",',
    `"password":"${CLAVE}","role":"admin","id":999,"user_id":999,`,
    '"__proto__":{"role":"admin","isAdmin":true},"constructor":{"prototype":{"isAdmin":true}}}',
  ].join('');

  pool.setNextResult([]); // findUserByEmail: el correo está libre
  pool.setNextResult([
    {
      id: 42,
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      role: 'user',
      created_at: USUARIO.created_at,
    },
  ]);

  const respuesta = await enviarJsonCrudo('post', '/api/auth/register', crudo);

  assert.equal(respuesta.status, 201, JSON.stringify(respuesta.body));
  assert.equal(respuesta.body.user.role, 'user');
  assert.equal(respuesta.body.user.id, 42);
  // findUserByEmail, INSERT de users y auditoría de AUTH_REGISTER.
  assert.equal(pool.llamadas.length, 3);
  exigirPrototipoLimpio();

  const insercion = pool.llamadas[1];
  assert.match(insercion.sql, /INSERT INTO users \(name, email, password, role\)/);
  assert.deepEqual(insercion.params.slice(0, 2), ['Ada Lovelace', 'ada@example.com']);
  assert.match(insercion.params[2], /^\$2[aby]\$\d{2}\$/);
  assert.equal(insercion.params[3], 'user', 'El rol siempre debe ser el de por defecto');
  assert.ok(!insercion.params.includes('admin'));
  assert.ok(!insercion.params.includes(999));

  const auditoria = pool.llamadas[2];
  assert.match(auditoria.sql, /INSERT INTO audit_logs/);
  assert.equal(auditoria.params[1], 'AUTH_REGISTER');
});

test('la actualización de perfil descarta role, id y user_id y conserva el rol real', async () => {
  await iniciarSesion();

  const crudo = JSON.stringify({
    name: 'Ada Lovelace',
    role: 'admin',
    id: 999,
    user_id: 999,
    isAdmin: true,
  });

  pool.setNextResult([{ ...USUARIO, name: 'Ada Lovelace' }]);
  const respuesta = await enviarJsonCrudo('put', '/api/auth/profile', crudo);

  assert.equal(respuesta.status, 200, JSON.stringify(respuesta.body));
  assert.equal(respuesta.body.user.role, 'user');
  assert.equal(respuesta.body.user.id, USUARIO.id);
  assert.equal(pool.llamadas.length, 1);

  const [actualizacion] = pool.llamadas;
  assert.match(actualizacion.sql, /SET name = \$1/);
  assert.ok(!actualizacion.sql.includes('role ='), 'El SQL no debe actualizar role');
  assert.ok(!actualizacion.sql.includes('user_id ='), 'El SQL no debe actualizar user_id');
  assert.deepEqual(actualizacion.params, ['Ada Lovelace', USUARIO.id]);
});

test('un perfil que solo intenta cambiar role se rechaza sin consultar la base', async () => {
  await iniciarSesion();

  const respuesta = await agente.put('/api/auth/profile').send({ role: 'admin' });

  assert.equal(respuesta.status, 400);
  assert.equal(respuesta.body.error, 'Datos inválidos');
  assert.deepEqual(respuesta.body.detalles, [
    { campo: 'cuerpo', mensaje: 'Enviá al menos un campo para actualizar' },
  ]);
  assert.equal(pool.llamadas.length, 0);
});

test('la creación de libros fija el dueño desde la sesión y descarta id/user_id del cuerpo', async () => {
  await iniciarSesion();

  const crudo = JSON.stringify({
    title: 'Dune',
    author: 'Frank Herbert',
    id: 123,
    user_id: 999,
    userId: 999,
    role: 'admin',
    isAdmin: true,
  });

  pool.setNextResult([{ id: 55, title: 'Dune', author: 'Frank Herbert', user_id: USUARIO.id }]);
  const respuesta = await enviarJsonCrudo('post', '/api/books', crudo);

  assert.equal(respuesta.status, 201, JSON.stringify(respuesta.body));
  assert.equal(respuesta.body.book.user_id, USUARIO.id);
  assert.equal(pool.llamadas.length, 1);

  const [insercion] = pool.llamadas;
  assert.match(insercion.sql, /VALUES \(\$1, \$2, \$3, \$4, \$5, \$6, \$7, \$8, \$9, \$10, \$11, \$12\)/);
  assert.equal(insercion.params.length, 12);
  assert.equal(insercion.params[11], USUARIO.id, 'user_id debe venir de la sesión');
  assert.ok(!insercion.params.includes(999));
  assert.ok(!insercion.params.includes('admin'));
});

test('un usuario normal no puede cambiar roles por el panel de administración', async () => {
  await iniciarSesion();

  const respuesta = await agente.put(`/api/users/${USUARIO.id}/role`).send({ role: 'admin' });

  assert.equal(respuesta.status, 403);
  assert.deepEqual(respuesta.body, { error: 'Acceso solo para administradores' });
  assert.equal(pool.llamadas.length, 0);
});

// ------------------------------------------------------------
// 3. Contaminación de prototipos y límite del cuerpo
// ------------------------------------------------------------
test('un JSON con __proto__ y constructor no contamina Object.prototype ni la sesión', async () => {
  await iniciarSesion();

  const crudo =
    '{"__proto__":{"isAdmin":true,"role":"admin"},' +
    '"constructor":{"prototype":{"polluted":true}},' +
    '"name":"Ada Lovelace"}';

  pool.setNextResult([{ ...USUARIO, name: 'Ada Lovelace' }]);
  const respuesta = await enviarJsonCrudo('put', '/api/auth/profile', crudo);

  assert.equal(respuesta.status, 200, JSON.stringify(respuesta.body));
  assert.equal(respuesta.body.user.role, 'user');
  assert.equal(respuesta.body.user.isAdmin, undefined);
  exigirPrototipoLimpio();

  const [actualizacion] = pool.llamadas;
  assert.ok(!actualizacion.sql.includes('__proto__'));
  assert.ok(!actualizacion.sql.includes('constructor'));
  assert.deepEqual(actualizacion.params, ['Ada Lovelace', USUARIO.id]);
});

test('un cuerpo JSON mayor a 100 KB se rechaza con 413 sin llegar a la base', async () => {
  const crudo = JSON.stringify({
    name: 'Ada',
    email: 'ada@example.com',
    password: CLAVE,
    relleno: 'x'.repeat(110 * 1024),
  });

  const respuesta = await enviarJsonCrudo('post', '/api/auth/register', crudo);

  assert.equal(respuesta.status, 413);
  assert.equal(respuesta.body.error, 'El cuerpo de la solicitud supera el límite permitido (100 KB)');
  assert.equal(pool.llamadas.length, 0);
  exigirPrototipoLimpio();
});

// ------------------------------------------------------------
// 4. Cabeceras de seguridad
// ------------------------------------------------------------
test('las respuestas no exponen X-Powered-By y aplican las cabeceras de Helmet', async () => {
  for (const ruta of ['/api/health', '/', '/api/ruta-inexistente']) {
    const respuesta = await request(app).get(ruta);

    assert.equal(respuesta.headers['x-powered-by'], undefined, `${ruta} expone X-Powered-By`);
    assert.equal(
      respuesta.headers['x-content-type-options'],
      'nosniff',
      `${ruta} no aplica X-Content-Type-Options`
    );
    assert.equal(
      respuesta.headers['referrer-policy'],
      'strict-origin-when-cross-origin',
      `${ruta} no aplica Referrer-Policy`
    );
  }

  const salud = await request(app).get('/api/health');
  const csp = salud.headers['content-security-policy'];

  assert.ok(csp, 'Falta la cabecera Content-Security-Policy');
  for (const directiva of [
    "default-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "script-src-attr 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ]) {
    assert.ok(csp.includes(directiva), `La CSP no incluye ${directiva}`);
  }

  assert.equal(csp.includes('unsafe-eval'), false, 'La CSP no debe permitir eval');
  // Las portadas subidas se sirven del mismo origen (/api/books/:id/cover):
  // img-src debe permitir 'self' y no abrir orígenes externos ni comodines.
  const directivaImagenes = csp
    .split(';')
    .map((directiva) => directiva.trim())
    .find((directiva) => directiva.startsWith('img-src'));
  assert.ok(directivaImagenes, 'La CSP debe declarar img-src');
  assert.match(directivaImagenes, /'self'/, 'img-src debe permitir el propio origen');
  assert.doesNotMatch(
    directivaImagenes,
    /https?:|\*/,
    'img-src no debe abrir orígenes externos ni comodines para las portadas locales'
  );
  assert.equal(salud.headers['x-frame-options'], 'SAMEORIGIN');
  assert.equal(salud.headers['cross-origin-resource-policy'], 'same-origin');
  assert.equal(
    salud.headers['strict-transport-security'],
    undefined,
    'HSTS no debe forzarse fuera de producción'
  );
});
