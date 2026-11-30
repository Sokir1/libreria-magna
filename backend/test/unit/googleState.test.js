// ============================================================
// test/unit/googleState.test.js
// El flujo de Google emite un `state` real y lo renueva en cada pedido.
//
// Las credenciales dummy deben definirse ANTES de requerir app.js:
// config/env.js valida el par y config/passport.js registra la estrategia
// al importarse.
// ============================================================
'use strict';

process.env.SESSION_SECRET = 'secreto-de-pruebas-google-con-mas-de-32-caracteres';
process.env.GOOGLE_CLIENT_ID = 'cliente-de-pruebas.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = 'secreto-de-pruebas';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const app = require('../../app');

async function pedirRedireccionDeGoogle() {
  const respuesta = await request(app).get('/api/auth/google').redirects(0);
  assert.equal(respuesta.status, 302);
  return new URL(respuesta.headers.location);
}

test('GET /api/auth/google redirige a Google con un state no vacío', async () => {
  const destino = await pedirRedireccionDeGoogle();

  assert.equal(destino.origin, 'https://accounts.google.com');
  assert.equal(destino.searchParams.get('response_type'), 'code');
  assert.equal(destino.searchParams.get('client_id'), process.env.GOOGLE_CLIENT_ID);
  assert.ok(destino.searchParams.get('state'), 'falta el parámetro state');
});

test('dos pedidos de login generan states distintos', async () => {
  const primero = await pedirRedireccionDeGoogle();
  const segundo = await pedirRedireccionDeGoogle();

  assert.notEqual(primero.searchParams.get('state'), segundo.searchParams.get('state'));
});
