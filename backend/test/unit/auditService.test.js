// ============================================================
// test/unit/auditService.test.js
// Registro de auditoría con fakePool: SQL parametrizado, IP y
// tolerancia a fallos del almacén.
// ============================================================
'use strict';

process.env.SESSION_SECRET = 'secreto-de-pruebas-unitarias-con-mas-de-32-caracteres';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { crearFakePool } = require('../helpers/fakePool');
const db = require('../../config/db');
const auditService = require('../../services/auditService');

let pool;

beforeEach(() => {
  pool = crearFakePool();
  db.setPoolForTests(pool);
});

afterEach(() => {
  db.resetPoolForTests();
});

test('registrar inserta el evento con parámetros y toma la IP de la petición', async () => {
  const guardado = await auditService.registrar({
    accion: auditService.ACCIONES.USER_ROLE_CHANGED,
    actorUserId: 2,
    targetType: 'user',
    targetId: 9,
    metadata: { previous_role: 'user', role: 'admin' },
    req: { ip: '198.51.100.10' },
  });

  assert.equal(guardado, true);
  assert.equal(pool.llamadas.length, 1);

  const { sql, params } = pool.llamadas[0];
  assert.match(sql, /INSERT INTO audit_logs/);
  assert.match(sql, /\(actor_user_id, action, target_type, target_id, metadata, ip_address\)/);
  assert.match(sql, /VALUES \(\$1, \$2, \$3, \$4, \$5, \$6\)/);
  assert.deepEqual(params, [
    2,
    'USER_ROLE_CHANGED',
    'user',
    9,
    { previous_role: 'user', role: 'admin' },
    '198.51.100.10',
  ]);
});

test('registrar acepta ipAddress explícita y valores opcionales en null', async () => {
  await auditService.registrar({
    accion: auditService.ACCIONES.AUTH_LOGIN_FAILED,
    ipAddress: '192.0.2.44',
  });

  assert.deepEqual(pool.llamadas[0].params, [null, 'AUTH_LOGIN_FAILED', null, null, null, '192.0.2.44']);
});

test('registrar no propaga un fallo de la base y devuelve false', async () => {
  pool.setQueryHandler(async () => {
    throw new Error('audit_logs no existe');
  });

  const guardado = await auditService.registrar({
    accion: auditService.ACCIONES.AUTH_LOGIN,
    actorUserId: 1,
  });

  assert.equal(guardado, false);
});

test('registrar exige una acción y no consulta la base sin ella', async () => {
  await assert.rejects(() => auditService.registrar({}), /acción de auditoría/);
  assert.equal(pool.llamadas.length, 0);
});

test('obtenerIp usa req.ip, cae al socket, ignora vacíos y recorta a 45 caracteres', () => {
  assert.equal(auditService.obtenerIp({ ip: '203.0.113.1' }), '203.0.113.1');
  assert.equal(auditService.obtenerIp({ ip: '', socket: { remoteAddress: '::1' } }), '::1');
  assert.equal(auditService.obtenerIp({}), null);
  assert.equal(auditService.obtenerIp(null), null);

  const larga = 'x'.repeat(80);
  assert.equal(auditService.obtenerIp({ ip: larga }).length, 45);
});
