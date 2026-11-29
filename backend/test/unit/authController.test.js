// ============================================================
// test/unit/authController.test.js
// Regeneración de sesión y auditoría de autenticación con fakePool.
// No se toca PostgreSQL ni la red.
// ============================================================
'use strict';

process.env.SESSION_SECRET = 'secreto-de-pruebas-unitarias-con-mas-de-32-caracteres';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');

const { crearFakePool } = require('../helpers/fakePool');
const db = require('../../config/db');
const authController = require('../../controllers/authController');
const { ACCIONES } = require('../../services/auditService');

let pool;

beforeEach(() => {
  pool = crearFakePool();
  db.setPoolForTests(pool);
});

afterEach(() => {
  db.resetPoolForTests();
});

function crearRes() {
  const res = {
    statusCode: null,
    cuerpo: null,
    redireccion: null,
    status(codigo) {
      res.statusCode = codigo;
      return res;
    },
    json(cuerpo) {
      res.cuerpo = cuerpo;
      return res;
    },
    redirect(destino) {
      res.redireccion = destino;
      return res;
    },
    clearCookie(nombre) {
      res.cookieLimpiada = nombre;
      return res;
    },
  };
  return res;
}

/**
 * Request falso con una sesión que registra la regeneración igual que
 * express-session: reemplaza `req.session` por un objeto nuevo.
 */
function crearReq({ body = {}, usuario = null, session: inicial = {} } = {}) {
  const req = {
    body,
    user: usuario,
    id: 'req-unit',
    ip: '203.0.113.7',
    log: { warn() {} },
    session: { ...inicial },
  };
  let regeneraciones = 0;
  let usuarioAlRegenerar = 'no-llamado';

  req.session.regenerate = (callback) => {
    regeneraciones += 1;
    usuarioAlRegenerar = req.session.user;
    req.session = { id: `sesion-${regeneraciones}`, cookie: {} };
    callback(null);
  };
  req.session.destroy = (callback) => callback(null);

  req.regeneraciones = () => regeneraciones;
  req.usuarioAlRegenerar = () => usuarioAlRegenerar;

  return req;
}

async function crearHash(password) {
  return bcrypt.hash(password, 4);
}

function ultimaAuditoria() {
  return pool.llamadas.filter((llamada) => llamada.sql.includes('INSERT INTO audit_logs')).at(-1);
}

// ------------------------------------------------------------
// regenerateSession
// ------------------------------------------------------------
test('regenerateSession conserva el estado no autenticado y descarta credenciales', async () => {
  const req = crearReq({
    session: {
      user: { id: 1, role: 'user' },
      passport: { user: 1 },
      carrito: 'temporal',
      tema: 'oscuro',
      cookie: { originalMaxAge: 1 },
    },
  });

  await authController.regenerateSession(req);

  assert.equal(req.regeneraciones(), 1);
  assert.equal(req.session.carrito, 'temporal');
  assert.equal(req.session.tema, 'oscuro');
  assert.equal(req.session.user, undefined);
  assert.equal(req.session.passport, undefined);
  assert.deepEqual(req.session.cookie, {});
});

test('regenerateSession rechaza si el almacén de sesiones falla', async () => {
  const req = crearReq();
  req.session.regenerate = (callback) => callback(new Error('almacén caído'));

  await assert.rejects(() => authController.regenerateSession(req), /almacén caído/);
});

// ------------------------------------------------------------
// Login
// ------------------------------------------------------------
test('login regenera la sesión antes de guardar el usuario y audita AUTH_LOGIN', async () => {
  const hash = await crearHash('ClaveSegura1');
  const usuario = { id: 5, name: 'Ana', email: 'ana@example.com', role: 'user', password: hash };
  pool.setNextResult([usuario]);

  const req = crearReq({
    body: { email: 'ANA@EXAMPLE.COM', password: 'ClaveSegura1' },
    session: { carrito: 'temporal' },
  });
  const res = crearRes();

  await authController.login(req, res);

  assert.equal(req.regeneraciones(), 1);
  assert.equal(req.usuarioAlRegenerar(), undefined, 'no adjunta el usuario antes de regenerar');
  assert.equal(req.session.carrito, 'temporal');
  assert.deepEqual(req.session.user, {
    id: 5,
    name: 'Ana',
    email: 'ana@example.com',
    role: 'user',
  });
  assert.equal(res.statusCode, null);
  assert.deepEqual(res.cuerpo.user, req.session.user);

  const auditoria = ultimaAuditoria();
  assert.ok(auditoria, 'debe insertar el evento de auditoría');
  assert.deepEqual(auditoria.params, [
    5,
    ACCIONES.AUTH_LOGIN,
    'user',
    5,
    { email: 'ana@example.com', metodo: 'password' },
    '203.0.113.7',
  ]);
});

test('login fallido no regenera la sesión y audita AUTH_LOGIN_FAILED', async () => {
  pool.setNextResult([]);

  const req = crearReq({
    body: { email: 'nadie@example.com', password: 'ClaveSegura1' },
    session: { tema: 'claro' },
  });
  const res = crearRes();

  await authController.login(req, res);

  assert.equal(res.statusCode, 401);
  assert.equal(req.regeneraciones(), 0);
  assert.equal(req.session.user, undefined);
  assert.equal(req.session.tema, 'claro');

  const auditoria = ultimaAuditoria();
  assert.ok(auditoria);
  assert.deepEqual(auditoria.params, [
    null,
    ACCIONES.AUTH_LOGIN_FAILED,
    null,
    null,
    { email: 'nadie@example.com' },
    '203.0.113.7',
  ]);
});

test('login fallido con usuario existente no expone el motivo y lo usa como objetivo', async () => {
  const hash = await crearHash('ClaveSegura1');
  pool.setNextResult([{ id: 8, name: 'Bruno', email: 'bruno@example.com', role: 'user', password: hash }]);

  const req = crearReq({
    body: { email: 'bruno@example.com', password: 'Incorrecta1' },
  });
  const res = crearRes();

  await authController.login(req, res);

  assert.equal(res.statusCode, 401);
  assert.equal(res.cuerpo.error, 'Correo o contraseña incorrectos');

  const auditoria = ultimaAuditoria();
  assert.deepEqual(auditoria.params.slice(0, 4), [null, ACCIONES.AUTH_LOGIN_FAILED, 'user', 8]);
});

// ------------------------------------------------------------
// Registro
// ------------------------------------------------------------
test('register regenera la sesión y audita AUTH_REGISTER', async () => {
  pool.setNextResult([]);
  pool.setNextResult([{ id: 11, name: 'Carla', email: 'carla@example.com', role: 'user', created_at: 'x' }]);

  const req = crearReq({
    body: { name: 'Carla', email: 'CARLA@EXAMPLE.COM', password: 'ClaveSegura1' },
    session: { carrito: 'temporal' },
  });
  const res = crearRes();

  await authController.register(req, res);

  assert.equal(req.regeneraciones(), 1);
  assert.equal(req.usuarioAlRegenerar(), undefined);
  assert.equal(req.session.carrito, 'temporal');
  assert.equal(res.statusCode, 201);
  assert.equal(res.cuerpo.user.email, 'carla@example.com');

  const auditoria = ultimaAuditoria();
  assert.ok(auditoria);
  assert.deepEqual(auditoria.params.slice(0, 4), [11, ACCIONES.AUTH_REGISTER, 'user', 11]);
});

// ------------------------------------------------------------
// Callback de Google
// ------------------------------------------------------------
test('googleCallback regenera la sesión, guarda el usuario y audita AUTH_LOGIN', async () => {
  const req = crearReq({
    usuario: { id: 3, name: 'Dani', email: 'dani@example.com', role: 'user' },
    session: { carrito: 'temporal', passport: { user: 3 } },
  });
  const res = crearRes();

  await authController.googleCallback(req, res);

  assert.equal(req.regeneraciones(), 1);
  assert.equal(req.session.carrito, 'temporal');
  assert.equal(req.session.passport, undefined);
  assert.deepEqual(req.session.user, {
    id: 3,
    name: 'Dani',
    email: 'dani@example.com',
    role: 'user',
  });
  assert.equal(res.redireccion, '/dashboard.html');

  const auditoria = ultimaAuditoria();
  assert.deepEqual(auditoria.params.slice(0, 4), [3, ACCIONES.AUTH_LOGIN, 'user', 3]);
  assert.deepEqual(auditoria.params[4], { email: 'dani@example.com', metodo: 'google' });
});

// ------------------------------------------------------------
// Logout
// ------------------------------------------------------------
test('logout destruye la sesión, limpia la cookie y confirma', async () => {
  const res = crearRes();

  await new Promise((resolve) => {
    authController.logout(crearReq(), res);
    resolve();
  });

  assert.equal(res.cookieLimpiada, 'lm.sid');
  assert.deepEqual(res.cuerpo, { message: 'Sesión cerrada' });
});

test('logout responde 500 si el almacén de sesiones falla', async () => {
  const req = crearReq();
  req.session.destroy = (callback) => callback(new Error('almacén caído'));
  const res = crearRes();

  await new Promise((resolve) => {
    authController.logout(req, res);
    resolve();
  });

  assert.equal(res.statusCode, 500);
  assert.equal(res.cuerpo.error, 'Error al cerrar sesión');
});
