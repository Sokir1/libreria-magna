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
const { validateBody } = require('../../middleware/validate');
const { passwordActualizar } = require('../../schemas');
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
  const creadoEl = '2026-01-01T00:00:00.000Z';
  const usuario = {
    id: 5,
    name: 'Ana',
    email: 'ana@example.com',
    role: 'user',
    avatar_url: '',
    created_at: creadoEl,
    password: hash,
  };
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
    avatar_url: '',
    created_at: creadoEl,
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
  pool.setNextResult([
    { id: 11, name: 'Carla', email: 'carla@example.com', role: 'user', avatar_url: '', created_at: 'x' },
  ]);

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
  const creadoEl = '2026-02-02T00:00:00.000Z';
  const req = crearReq({
    usuario: {
      id: 3,
      name: 'Dani',
      email: 'dani@example.com',
      role: 'user',
      avatar_url: 'https://example.com/dani.png',
      created_at: creadoEl,
    },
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
    avatar_url: 'https://example.com/dani.png',
    created_at: creadoEl,
  });
  assert.equal(res.redireccion, '/dashboard.html');

  const auditoria = ultimaAuditoria();
  assert.deepEqual(auditoria.params.slice(0, 4), [3, ACCIONES.AUTH_LOGIN, 'user', 3]);
  assert.deepEqual(auditoria.params[4], { email: 'dani@example.com', metodo: 'google' });
});

// ------------------------------------------------------------
// Cambio de contraseña
// ------------------------------------------------------------
const USUARIA_CAMBIO = {
  id: 9,
  name: 'Eva',
  email: 'eva@example.com',
  role: 'user',
  avatar_url: '',
  created_at: '2026-03-03T00:00:00.000Z',
};

function crearReqCambio({ body, session }) {
  return crearReq({
    body,
    session: session ?? { user: { id: 9, role: 'user' }, carrito: 'temporal' },
  });
}

test('updatePassword valida la actual, regenera la sesión y audita el cambio', async () => {
  const hash = await crearHash('ClaveActual1');
  pool.setNextResult([{ password: hash }]);
  pool.setNextResult([]); // DELETE de las sesiones del usuario
  pool.setNextResult([USUARIA_CAMBIO]);

  const req = crearReqCambio({
    body: {
      currentPassword: 'ClaveActual1',
      newPassword: 'ClaveNueva2',
      confirmPassword: 'ClaveNueva2',
    },
  });
  const res = crearRes();

  await authController.updatePassword(req, res);

  assert.equal(res.statusCode, null);
  assert.equal(res.cuerpo.message, 'Contraseña actualizada');
  assert.equal(res.cuerpo.user.password, undefined, 'nunca devuelve el hash');
  assert.equal(req.regeneraciones(), 1);
  assert.equal(req.session.id, 'sesion-1', 'la sesión se regenera antes de guardar el usuario');
  assert.equal(req.session.carrito, 'temporal');
  assert.deepEqual(req.session.user, USUARIA_CAMBIO);
  assert.deepEqual(res.cuerpo.user, USUARIA_CAMBIO);

  const consultaHash = pool.llamadas.find((llamada) => llamada.sql.includes('SELECT password FROM users'));
  assert.deepEqual(consultaHash.params, [9]);

  const actualizacion = pool.llamadas.find((llamada) => llamada.sql.includes('UPDATE users SET password'));
  assert.match(actualizacion.sql, /RETURNING id, name, email, role, avatar_url, created_at/);
  assert.equal(actualizacion.params[1], 9);
  assert.notEqual(actualizacion.params[0], 'ClaveNueva2', 'guarda un hash, no la contraseña');
  assert.match(actualizacion.params[0], /^\$2[aby]\$/, 'el hash debe ser bcrypt');

  const revocacion = pool.llamadas.find((llamada) => llamada.sql.includes('DELETE FROM session'));
  assert.deepEqual(revocacion.params, ['9'], 'revoca las sesiones del usuario de la sesión');
  assert.ok(
    pool.llamadas.indexOf(revocacion) < pool.llamadas.indexOf(actualizacion),
    'revoca antes de actualizar: si el UPDATE falla, la sesión robada ya murió'
  );

  const auditoria = ultimaAuditoria();
  assert.ok(auditoria);
  assert.deepEqual(auditoria.params.slice(0, 4), [9, ACCIONES.AUTH_PASSWORD_CHANGED, 'user', 9]);
});

test('updatePassword con la contraseña actual incorrecta responde 400 sin tocarla', async () => {
  const hash = await crearHash('ClaveActual1');
  pool.setNextResult([{ password: hash }]);

  const req = crearReqCambio({
    body: { currentPassword: 'NoEsLaCorrecta1', newPassword: 'ClaveNueva2' },
  });
  const res = crearRes();

  await authController.updatePassword(req, res);

  assert.equal(res.statusCode, 400);
  assert.equal(res.cuerpo.error, 'La contraseña actual no es correcta');
  assert.equal(req.regeneraciones(), 0);
  assert.equal(req.session.user.email, undefined, 'la sesión sigue intacta');
  assert.equal(
    pool.llamadas.filter((llamada) => llamada.sql.includes('UPDATE users SET password')).length,
    0,
    'no debe actualizar la contraseña'
  );
  assert.equal(
    pool.llamadas.filter((llamada) => llamada.sql.includes('DELETE FROM session')).length,
    0,
    'no revoca sesiones si la contraseña actual es incorrecta'
  );

  const auditoria = ultimaAuditoria();
  assert.deepEqual(auditoria.params.slice(0, 4), [9, ACCIONES.AUTH_PASSWORD_CHANGE_FAILED, 'user', 9]);
});

test('updatePassword cambia solo la contraseña del usuario de la sesión', async () => {
  const hash = await crearHash('ClaveActual1');
  pool.setNextResult([{ password: hash }]);
  pool.setNextResult([]); // DELETE de las sesiones del usuario
  pool.setNextResult([USUARIA_CAMBIO]);

  const req = crearReqCambio({
    body: {
      currentPassword: 'ClaveActual1',
      newPassword: 'ClaveNueva2',
      // Intento de asignación masiva: el esquema los descarta, pero aunque
      // llegaran al controlador el id de la sesión manda.
      id: 999,
      userId: 999,
    },
  });
  const res = crearRes();

  await authController.updatePassword(req, res);

  assert.equal(res.statusCode, null);
  const consultaHash = pool.llamadas.find((llamada) => llamada.sql.includes('SELECT password FROM users'));
  assert.deepEqual(consultaHash.params, [9]);
  const actualizacion = pool.llamadas.find((llamada) => llamada.sql.includes('UPDATE users SET password'));
  assert.equal(actualizacion.params[1], 9, 'solo puede actualizar su propia cuenta');
});

test('la validación del cambio de contraseña rechaza una nueva inválida con 400', () => {
  const req = {
    body: { currentPassword: 'ClaveActual1', newPassword: 'corta' },
    id: 'req-password',
  };
  const res = crearRes();
  let siguiente = false;

  validateBody(passwordActualizar)(req, res, () => {
    siguiente = true;
  });

  assert.equal(res.statusCode, 400);
  assert.equal(res.cuerpo.error, 'Datos inválidos');
  assert.ok(
    res.cuerpo.detalles.some(
      (detalle) =>
        detalle.campo === 'newPassword' &&
        detalle.mensaje === 'La contraseña debe tener al menos 8 caracteres'
    ),
    `detalles: ${JSON.stringify(res.cuerpo.detalles)}`
  );
  assert.equal(siguiente, false, 'no debe llegar al controlador');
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
