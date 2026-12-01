// ============================================================
// test/unit/authService.test.js
// Pruebas del servicio de usuarios con bcrypt real y fakePool.
// No se toca PostgreSQL ni la red.
// ============================================================
'use strict';

// config/env.js exige SESSION_SECRET al importarse (vía config/db.js).
process.env.SESSION_SECRET = 'secreto-de-pruebas-unitarias-con-mas-de-32-caracteres';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');

const { crearFakePool } = require('../helpers/fakePool');
const db = require('../../config/db');
const authService = require('../../services/authService');

let pool;

beforeEach(() => {
  pool = crearFakePool();
  db.setPoolForTests(pool);
});

afterEach(() => {
  db.resetPoolForTests();
});

// ------------------------------------------------------------
// Contraseñas
// ------------------------------------------------------------
test('createUser hashea la contraseña y no guarda ni devuelve el texto plano', async () => {
  pool.setNextResult([
    {
      id: 1,
      name: 'Ana',
      email: 'ana@example.com',
      role: 'user',
      created_at: '2026-01-01T00:00:00.000Z',
    },
  ]);

  const usuario = await authService.createUser({
    name: 'Ana',
    email: 'ana@example.com',
    password: 'secreta1',
  });

  const { sql, params } = pool.llamadas[0];
  const hash = params[2];

  assert.match(sql, /INSERT INTO users \(name, email, password, role\)/);
  assert.match(sql, /RETURNING id, name, email, role, avatar_url, created_at/);
  assert.match(sql, /VALUES \(\$1, \$2, \$3, \$4\)/);
  assert.ok(!sql.includes('password_hash'));
  assert.deepEqual(params.slice(0, 2), ['Ana', 'ana@example.com']);
  assert.notEqual(hash, 'secreta1');
  assert.match(hash, /^\$2[aby]\$10\$/);

  assert.equal(usuario.password, undefined);
  assert.equal(usuario.password_hash, undefined);
  assert.equal(await authService.validatePassword('secreta1', hash), true);
  assert.equal(await authService.validatePassword('incorrecta1', hash), false);
});

test('createUser genera un hash distinto en cada llamada', async () => {
  let secuencia = 0;
  pool.setQueryHandler(() => ({
    rows: [
      {
        id: (secuencia += 1),
        name: 'Ana',
        email: 'ana@example.com',
        role: 'user',
      },
    ],
    rowCount: 1,
  }));

  await authService.createUser({
    name: 'Ana',
    email: 'ana@example.com',
    password: 'mismaClave1',
  });
  await authService.createUser({
    name: 'Ana',
    email: 'ana@example.com',
    password: 'mismaClave1',
  });

  const [hash1, hash2] = pool.llamadas.map((llamada) => llamada.params[2]);

  assert.notEqual(hash1, hash2);
  assert.equal(await authService.validatePassword('mismaClave1', hash1), true);
  assert.equal(await authService.validatePassword('mismaClave1', hash2), true);
});

test('login con contraseña incorrecta no valida al usuario', async () => {
  const hash = await bcrypt.hash('correcta1', 10);
  pool.setNextResult([{ id: 1, name: 'Ana', email: 'ana@example.com', password: hash }]);

  const usuario = await authService.findUserByEmail('ana@example.com');

  assert.equal(await authService.validatePassword('incorrecta1', usuario.password), false);
  assert.equal(await authService.validatePassword('correcta1', usuario.password), true);
});

test('getPasswordHash devuelve el hash guardado o null si no hay usuario', async () => {
  pool.setNextResult([{ password: 'hash-bcrypt' }]);

  assert.equal(await authService.getPasswordHash(7), 'hash-bcrypt');
  assert.match(pool.llamadas[0].sql, /^SELECT password FROM users WHERE id = \$1$/);
  assert.deepEqual(pool.llamadas[0].params, [7]);

  pool.reset();
  assert.equal(await authService.getPasswordHash(404), null);
});

test('updatePassword guarda un hash nuevo y devuelve la fila pública', async () => {
  const fila = {
    id: 7,
    name: 'Ana',
    email: 'ana@example.com',
    role: 'user',
    avatar_url: '',
    created_at: '2026-01-01T00:00:00.000Z',
  };
  pool.setNextResult([fila]);

  const usuario = await authService.updatePassword(7, 'nuevaClave1');

  const { sql, params } = pool.llamadas[0];
  assert.match(sql, /UPDATE users SET password = \$1/);
  assert.match(sql, /RETURNING id, name, email, role, avatar_url, created_at/);
  assert.deepEqual(params.slice(1), [7]);
  assert.notEqual(params[0], 'nuevaClave1');
  assert.match(params[0], /^\$2[aby]\$10\$/);
  assert.equal(await authService.validatePassword('nuevaClave1', params[0]), true);
  assert.deepEqual(usuario, fila);
});

test('revokeSessions borra solo las sesiones del usuario y compara el id como texto', async () => {
  pool.setNextResult([]);

  await authService.revokeSessions(42);

  const { sql, params } = pool.llamadas[0];
  assert.match(sql, /^DELETE FROM session WHERE sess->'user'->>'id' = \$1$/);
  assert.deepEqual(params, ['42'], 'JSONB devuelve el id como cadena');
});

// ------------------------------------------------------------
// Búsqueda de usuarios
// ------------------------------------------------------------
test('findUserByEmail detecta un correo ya registrado y devuelve null si no existe', async () => {
  pool.setNextResult([{ id: 1, email: 'ana@example.com', password: 'hash' }]);

  const existente = await authService.findUserByEmail('ana@example.com');

  assert.deepEqual(existente, {
    id: 1,
    email: 'ana@example.com',
    password: 'hash',
  });
  assert.match(pool.llamadas[0].sql, /SELECT \* FROM users WHERE email = \$1/);
  assert.deepEqual(pool.llamadas[0].params, ['ana@example.com']);

  pool.reset();
  pool.setNextResult([]);

  assert.equal(await authService.findUserByEmail('nadie@example.com'), null);
});

test('findUserById solo pide columnas públicas', async () => {
  pool.setNextResult([{ id: 2, name: 'Ana', email: 'ana@example.com' }]);

  const usuario = await authService.findUserById(2);

  assert.deepEqual(usuario, { id: 2, name: 'Ana', email: 'ana@example.com' });
  assert.match(
    pool.llamadas[0].sql,
    /SELECT id, name, email, role, avatar_url, created_at FROM users WHERE id = \$1/
  );
  assert.ok(!pool.llamadas[0].sql.includes('password'));
  assert.deepEqual(pool.llamadas[0].params, [2]);

  pool.reset();
  pool.setNextResult([]);

  assert.equal(await authService.findUserById(99), null);
});

// ------------------------------------------------------------
// Listado de usuarios (panel admin)
// ------------------------------------------------------------
test('getUsers pagina y filtra con SQL parametrizado', async () => {
  pool.setNextResult([{ total: 3 }]);
  pool.setNextResult([{ id: 1, name: 'Ana', role: 'admin' }]);

  const resultado = await authService.getUsers({
    page: 2,
    limit: 10,
    q: 'ana_',
    role: 'admin',
  });

  assert.equal(pool.llamadas.length, 2);
  const [consultaTotal, consultaFilas] = pool.llamadas;

  assert.match(
    consultaTotal.sql,
    /FROM users u WHERE u\.role = \$1 AND \(u\.name ILIKE \$2 ESCAPE '\\' OR u\.email ILIKE \$2 ESCAPE '\\'\)/
  );
  assert.deepEqual(consultaTotal.params, ['admin', '%ana\\_%']);
  assert.match(consultaFilas.sql, /ORDER BY u\.created_at DESC, u\.id DESC/);
  assert.match(consultaFilas.sql, /LIMIT \$3 OFFSET \$4/);
  assert.deepEqual(consultaFilas.params, ['admin', '%ana\\_%', 10, 10]);
  assert.ok(!consultaFilas.sql.includes('password'));

  assert.deepEqual(resultado, {
    rows: [{ id: 1, name: 'Ana', role: 'admin' }],
    total: 3,
    page: 2,
    limit: 10,
  });
});

test('getUsers sin filtros usa la paginación por defecto y no agrega WHERE', async () => {
  pool.setNextResult([{ total: 0 }]);
  pool.setNextResult([]);

  const resultado = await authService.getUsers({ q: '   ' });

  assert.doesNotMatch(pool.llamadas[0].sql, /WHERE/);
  assert.doesNotMatch(pool.llamadas[1].sql, /WHERE/);
  assert.deepEqual(pool.llamadas[0].params, []);
  assert.deepEqual(pool.llamadas[1].params, [20, 0]);
  assert.deepEqual(resultado, { rows: [], total: 0, page: 1, limit: 20 });
});

test('cambiarRolConGuarda bloquea la baja del último admin con ROLLBACK', async () => {
  pool.setNextResult([]); // BEGIN
  pool.setNextResult([{ id: 5, role: 'admin' }]);

  const resultado = await authService.cambiarRolConGuarda(5, 'user');

  assert.deepEqual(resultado, { guardado: false, usuario: null });
  assert.deepEqual(
    pool.llamadas.map((llamada) => llamada.sql),
    [
      'BEGIN',
      "SELECT id FROM users WHERE role = 'admin' ORDER BY id FOR UPDATE",
      'ROLLBACK',
    ],
    'no debe ejecutar el UPDATE y debe cerrar la transacción'
  );
  assert.equal(pool.clientes[0].liberado, true);
});

test('cambiarRolConGuarda cambia el rol cuando hay otro admin y confirma', async () => {
  const fila = { id: 5, name: 'Ana', email: 'ana@example.com', role: 'user' };
  pool.setNextResult([]); // BEGIN
  pool.setNextResult([
    { id: 3, role: 'admin' },
    { id: 5, role: 'admin' },
  ]);
  pool.setNextResult([fila]);

  const resultado = await authService.cambiarRolConGuarda(5, 'user');

  assert.deepEqual(resultado, { guardado: true, usuario: fila });
  assert.deepEqual(pool.llamadas[2].params, ['user', 5]);
  assert.match(
    pool.llamadas[2].sql,
    /UPDATE users SET role = \$1 WHERE id = \$2 RETURNING id, name, email, role/
  );
  assert.equal(pool.llamadas[3].sql, 'COMMIT');
  assert.equal(pool.clientes[0].liberado, true);
});

test('cambiarRolConGuarda permite ascender aunque todavía no haya admins', async () => {
  pool.setNextResult([]); // BEGIN
  pool.setNextResult([]);
  pool.setNextResult([{ id: 9, name: 'Beto', role: 'admin' }]);

  const resultado = await authService.cambiarRolConGuarda(9, 'admin');

  assert.equal(resultado.guardado, true);
  assert.equal(resultado.usuario.role, 'admin');
});

test('cambiarRolConGuarda hace ROLLBACK y propaga si el UPDATE falla', async () => {
  pool.setQueryHandler(async (sql) => {
    if (sql.includes('SELECT id FROM users WHERE role')) {
      return {
        rows: [
          { id: 3, role: 'admin' },
          { id: 5, role: 'admin' },
        ],
        rowCount: 2,
      };
    }
    if (sql.includes('UPDATE users SET role')) {
      throw new Error('fallo de escritura');
    }
    return { rows: [], rowCount: 0 };
  });

  await assert.rejects(authService.cambiarRolConGuarda(5, 'user'), /fallo de escritura/);

  const sentencias = pool.llamadas.map((llamada) => llamada.sql);
  assert.equal(sentencias[0], 'BEGIN');
  assert.ok(sentencias.includes('ROLLBACK'), `sin ROLLBACK en ${sentencias.join(' | ')}`);
  assert.ok(!sentencias.includes('COMMIT'));
  assert.equal(pool.clientes[0].liberado, true);
});

test('eliminarUsuarioConGuarda impide eliminar el último admin y elimina en transacción cuando quedan más', async () => {
  pool.setQueryHandler(async (sql) => {
    if (sql.includes('SELECT id FROM users WHERE role')) {
      return { rows: [{ id: 5 }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });

  const bloqueado = await authService.eliminarUsuarioConGuarda(5);
  assert.deepEqual(bloqueado, { eliminado: false, ultimoAdmin: true, usuario: null });
  const sentenciasBloqueo = pool.llamadas.map((l) => l.sql);
  assert.equal(sentenciasBloqueo[0], 'BEGIN');
  assert.ok(sentenciasBloqueo.includes('ROLLBACK'));
  assert.equal(pool.clientes[0].liberado, true);

  pool.reset();
  pool.setQueryHandler(async (sql) => {
    if (sql.includes('SELECT id FROM users WHERE role')) {
      return { rows: [{ id: 3 }, { id: 5 }], rowCount: 2 };
    }
    if (sql.includes('DELETE FROM users WHERE id')) {
      return { rows: [{ id: 5 }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });

  const ok = await authService.eliminarUsuarioConGuarda(5);
  assert.deepEqual(ok, { eliminado: true, ultimoAdmin: false, usuario: { id: 5 } });
  const sentenciasOk = pool.llamadas.map((l) => l.sql);
  assert.equal(sentenciasOk[0], 'BEGIN');
  assert.ok(sentenciasOk.includes('COMMIT'));
  assert.equal(pool.clientes[0].liberado, true);
});

test('deleteUser devuelve null cuando no hay filas y el id cuando elimina', async () => {
  pool.setNextResult([]);

  assert.equal(await authService.deleteUser(4), null);
  assert.match(pool.llamadas[0].sql, /DELETE FROM users WHERE id = \$1 RETURNING id/);
  assert.deepEqual(pool.llamadas[0].params, [4]);

  pool.reset();
  pool.setNextResult([{ id: 4 }]);

  assert.deepEqual(await authService.deleteUser(4), { id: 4 });
});

// ------------------------------------------------------------
// Perfil
// ------------------------------------------------------------
test('updateProfile arma solo los campos enviados y devuelve null sin datos', async () => {
  assert.equal(await authService.updateProfile(7, {}), null);
  assert.equal(pool.llamadas.length, 0);

  pool.setNextResult([{ id: 7, name: 'Nuevo nombre', avatar_url: '' }]);

  const usuario = await authService.updateProfile(7, {
    name: 'Nuevo nombre',
    avatar_url: '',
  });

  assert.deepEqual(usuario, { id: 7, name: 'Nuevo nombre', avatar_url: '' });
  assert.match(pool.llamadas[0].sql, /SET name = \$1, avatar_url = \$2\s+WHERE id = \$3/);
  assert.ok(!pool.llamadas[0].sql.includes('password'));
  assert.deepEqual(pool.llamadas[0].params, ['Nuevo nombre', '', 7]);
});

test('updateProfile con un solo campo ajusta los marcadores y devuelve null sin fila', async () => {
  pool.setNextResult([]);

  const resultado = await authService.updateProfile(7, { name: 'Solo nombre' });

  assert.equal(resultado, null);
  assert.match(pool.llamadas[0].sql, /SET name = \$1\s+WHERE id = \$2/);
  assert.deepEqual(pool.llamadas[0].params, ['Solo nombre', 7]);
});

// ------------------------------------------------------------
// Errores
// ------------------------------------------------------------
test('los errores del pool se propagan sin silenciarse', async () => {
  pool.setQueryHandler(async () => {
    throw new Error('conexión perdida');
  });

  await assert.rejects(() => authService.findUserByEmail('ana@example.com'), /conexión perdida/);
  await assert.rejects(() => authService.getUsers({}), /conexión perdida/);
});
