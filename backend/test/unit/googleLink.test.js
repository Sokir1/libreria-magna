// ============================================================
// test/unit/googleLink.test.js
// Contrato de services/googleLink.js sin Passport ni red: helper de
// vinculación, opciones de la estrategia y verificación del perfil.
// ============================================================
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  SIN_PASSWORD_GOOGLE,
  puedeVincularGoogle,
  opcionesEstrategia,
  verificarGoogle,
} = require('../../services/googleLink');
const { crearFakePool } = require('../helpers/fakePool');

const CREDENCIALES = { clientID: 'cliente-de-pruebas', clientSecret: 'secreto-de-pruebas' };

function perfilDeGoogle({ email = 'Ana@Example.com', nombre = 'Ana Lectora' } = {}) {
  return {
    emails: [{ value: email }],
    displayName: nombre,
    photos: [{ value: 'https://lh3.googleusercontent.com/ana.png' }],
  };
}

function verificar(pool, profile) {
  return new Promise((resolve) => {
    verificarGoogle(pool, profile, (err, user, info) => resolve({ err, user, info }));
  });
}

test('puedeVincularGoogle solo acepta cuentas creadas por el flujo de Google', () => {
  assert.equal(puedeVincularGoogle({ password: SIN_PASSWORD_GOOGLE }), true);
  assert.equal(puedeVincularGoogle({ password: '$2b$12$hash-de-clave-local' }), false);
  assert.equal(puedeVincularGoogle(null), false);
});

test('opcionesEstrategia pide state real en el constructor y el callback esperado', () => {
  const opciones = opcionesEstrategia(CREDENCIALES);

  assert.equal(opciones.state, true);
  assert.equal(opciones.clientID, CREDENCIALES.clientID);
  assert.equal(opciones.clientSecret, CREDENCIALES.clientSecret);
  assert.equal(opciones.callbackURL, '/api/auth/google/callback');
});

test('verificarGoogle rechaza una cuenta local con contraseña sin crear ni autenticar', async () => {
  const pool = crearFakePool();
  pool.setNextResult([
    { id: 4, name: 'Ana', email: 'ana@example.com', password: '$2b$12$hash-de-clave-local' },
  ]);

  const { err, user, info } = await verificar(pool, perfilDeGoogle());

  assert.equal(err, null);
  assert.equal(user, false);
  assert.deepEqual(info, { message: 'google_exists' });
  assert.equal(pool.llamadas.length, 1, 'solo consulta; no debe insertar ni actualizar');
  assert.match(pool.llamadas[0].sql, /SELECT \* FROM users WHERE email = \$1/);
});

test('verificarGoogle autentica una cuenta que ya es de Google', async () => {
  const pool = crearFakePool();
  const cuenta = { id: 8, name: 'Ana', email: 'ana@example.com', password: SIN_PASSWORD_GOOGLE };
  pool.setNextResult([cuenta]);

  const { err, user, info } = await verificar(pool, perfilDeGoogle());

  assert.equal(err, null);
  assert.deepEqual(user, cuenta);
  assert.equal(info, undefined);
  assert.equal(pool.llamadas.length, 1);
});

test('verificarGoogle da de alta un correo nuevo con la marca sin contraseña', async () => {
  const pool = crearFakePool();
  const creada = { id: 9, name: 'Ana Lectora', email: 'ana@example.com', role: 'user' };
  pool.setNextResult([]);
  pool.setNextResult([creada]);

  const { err, user } = await verificar(pool, perfilDeGoogle());

  assert.equal(err, null);
  assert.deepEqual(user, creada);
  assert.equal(pool.llamadas.length, 2);
  assert.match(pool.llamadas[1].sql, /INSERT INTO users/);
  assert.deepEqual(pool.llamadas[1].params, [
    'Ana Lectora',
    'ana@example.com',
    SIN_PASSWORD_GOOGLE,
    'https://lh3.googleusercontent.com/ana.png',
  ]);
});
