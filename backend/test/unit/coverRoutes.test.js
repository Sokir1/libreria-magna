// ============================================================
// test/unit/coverRoutes.test.js
// Contrato HTTP de las portadas sin PostgreSQL: app.js real,
// fakePool y un directorio temporal para los archivos.
//
// Cubre 401 sin sesión, 404 para libros ajenos, 415 de magic bytes,
// 413 de tamaño, GET con ETag/304 y DELETE con limpieza en disco.
// ============================================================
'use strict';

process.env.SESSION_SECRET = 'secreto-de-pruebas-unitarias-con-mas-de-32-caracteres';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, beforeEach, afterEach, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const request = require('supertest');

// config/env.js lee COVERS_DIR al cargarse: debe definirse antes de app.js.
const DIRECTORIO_PORTADAS = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-portadas-http-'));
process.env.COVERS_DIR = DIRECTORIO_PORTADAS;

const app = require('../../app');
const db = require('../../config/db');
const authService = require('../../services/authService');
const { crearFakePool } = require('../helpers/fakePool');

const CLAVE = 'ClaveSegura123';
const HASH = bcrypt.hashSync(CLAVE, 4);

const USUARIO = {
  id: 7,
  name: 'Lectora',
  email: 'lectora@example.com',
  role: 'user',
  avatar_url: '',
  created_at: '2024-01-01T00:00:00.000Z',
};

const OTRO = {
  id: 9,
  name: 'Otra Persona',
  email: 'otra@example.com',
  role: 'user',
  avatar_url: '',
  created_at: '2024-01-01T00:00:00.000Z',
};

const USUARIOS_POR_ID = new Map([
  [USUARIO.id, USUARIO],
  [OTRO.id, OTRO],
]);
authService.findUserById = async (id) => USUARIOS_POR_ID.get(Number(id)) || null;

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('contenido de portada'),
]);

let pool;

beforeEach(async () => {
  pool = crearFakePool();
  db.setPoolForTests(pool);
  await fsp.rm(DIRECTORIO_PORTADAS, { recursive: true, force: true });
  await fsp.mkdir(DIRECTORIO_PORTADAS, { recursive: true });
});

afterEach(() => {
  db.resetPoolForTests();
});

after(async () => {
  await db.end();
  await fsp.rm(DIRECTORIO_PORTADAS, { recursive: true, force: true });
});

async function iniciarSesion(usuario = USUARIO) {
  const agente = request.agent(app);
  pool.setNextResult([{ ...usuario, password: HASH }]);
  const respuesta = await agente.post('/api/auth/login').send({ email: usuario.email, password: CLAVE });
  assert.equal(respuesta.status, 200, JSON.stringify(respuesta.body));
  pool.reset();
  return agente;
}

/** Encola la lectura de propiedad, el UPDATE y el libro que devuelve la API. */
function encolarSubida({ propietarioId = USUARIO.id } = {}) {
  pool.setNextResult([{ id: 5, user_id: propietarioId }]);
  pool.setNextResult([{ id: 5 }]);
  pool.setNextResult([
    {
      id: 5,
      user_id: propietarioId,
      title: 'Dune',
      author: 'Frank Herbert',
      cover_path: `${propietarioId}/5.png`,
      cover_url: '',
    },
  ]);
}

async function subirPortada(agente, buffer = PNG, tipo = 'image/png', id = 5) {
  return agente.post(`/api/books/${id}/cover`).set('Content-Type', tipo).send(buffer);
}

// ------------------------------------------------------------
// Sesión
// ------------------------------------------------------------
test('las tres rutas de portada responden 401 sin sesión', async () => {
  for (const [metodo, ruta] of [
    ['get', '/api/books/5/cover'],
    ['post', '/api/books/5/cover'],
    ['delete', '/api/books/5/cover'],
  ]) {
    const respuesta = await request(app)[metodo](ruta);
    assert.equal(respuesta.status, 401, `${metodo.toUpperCase()} ${ruta}`);
  }
});

// ------------------------------------------------------------
// Subida
// ------------------------------------------------------------
test('POST guarda un PNG propio y devuelve el endpoint de servido', async () => {
  const agente = await iniciarSesion();
  encolarSubida();

  const respuesta = await subirPortada(agente);

  assert.equal(respuesta.status, 200, JSON.stringify(respuesta.body));
  assert.equal(respuesta.body.message, 'Portada actualizada');
  assert.equal(respuesta.body.cover.url, '/api/books/5/cover');
  assert.equal(respuesta.body.cover.mime, 'image/png');
  assert.equal(respuesta.body.cover.bytes, PNG.length);
  assert.equal(respuesta.body.book.cover_url, '/api/books/5/cover');
  assert.equal(respuesta.body.book.cover_path, undefined);
  assert.deepEqual(await fsp.readFile(path.join(DIRECTORIO_PORTADAS, '7', '5.png')), PNG);

  assert.deepEqual(pool.llamadas[0].params, [5, false, USUARIO.id]);
  assert.deepEqual(pool.llamadas[1].params, ['7/5.png', 5, false, USUARIO.id]);
});

test('POST responde 404 para el libro de otra persona y no escribe archivos', async () => {
  const agente = await iniciarSesion(OTRO);
  pool.setNextResult([]);

  const respuesta = await subirPortada(agente);

  assert.equal(respuesta.status, 404);
  assert.equal(respuesta.body.error, 'Libro no encontrado');
  assert.equal(fs.existsSync(path.join(DIRECTORIO_PORTADAS, String(OTRO.id))), false);
});

test('POST rechaza por magic bytes aunque el Content-Type diga image/png', async () => {
  const agente = await iniciarSesion();

  const respuesta = await subirPortada(agente, Buffer.from('esto no es una imagen'));

  assert.equal(respuesta.status, 415);
  assert.match(respuesta.body.error, /PNG, JPEG o WebP/);
  assert.equal(pool.llamadas.length, 0, 'Una imagen inválida no debe llegar a la base');
});

test('POST responde 413 cuando la imagen supera los 2 MB', async () => {
  const agente = await iniciarSesion();
  const enorme = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]);

  const respuesta = await subirPortada(agente, enorme);

  assert.equal(respuesta.status, 413);
  assert.equal(respuesta.body.error, 'La portada no puede superar los 2 MB');
  assert.equal(pool.llamadas.length, 0);
});

test('POST responde 400 si el cuerpo no es binario', async () => {
  const agente = await iniciarSesion();

  const respuesta = await agente
    .post('/api/books/5/cover')
    .set('Content-Type', 'application/json')
    .send({ cover: 'no soy binario' });

  assert.equal(respuesta.status, 400);
  assert.match(respuesta.body.error, /cuerpo de la solicitud/);
});

// ------------------------------------------------------------
// Servido
// ------------------------------------------------------------
test('GET sirve el archivo propio con MIME, caché privada y ETag revalidable', async () => {
  const agente = await iniciarSesion();
  encolarSubida();
  assert.equal((await subirPortada(agente)).status, 200);

  pool.reset();
  pool.setNextResult([{ cover_path: '7/5.png' }]);
  const respuesta = await agente.get('/api/books/5/cover');

  assert.equal(respuesta.status, 200);
  assert.equal(respuesta.headers['content-type'], 'image/png');
  assert.match(respuesta.headers['cache-control'], /^private, max-age=0, must-revalidate$/);
  assert.match(respuesta.headers.etag, /^W\/"/);
  assert.deepEqual(respuesta.body, PNG);

  pool.reset();
  pool.setNextResult([{ cover_path: '7/5.png' }]);
  const revalidada = await agente.get('/api/books/5/cover').set('If-None-Match', respuesta.headers.etag);

  assert.equal(revalidada.status, 304);
  assert.ok(!revalidada.text, 'El 304 no debe traer cuerpo');
});

test('GET responde 404 para la portada de otro usuario', async () => {
  const agente = await iniciarSesion(OTRO);
  pool.setNextResult([]);

  const respuesta = await agente.get('/api/books/5/cover');

  assert.equal(respuesta.status, 404);
  assert.equal(respuesta.body.error, 'Portada no encontrada');
});

// ------------------------------------------------------------
// Borrado
// ------------------------------------------------------------
test('DELETE quita la portada y borra el archivo del disco', async () => {
  const agente = await iniciarSesion();
  encolarSubida();
  assert.equal((await subirPortada(agente)).status, 200);
  const archivo = path.join(DIRECTORIO_PORTADAS, '7', '5.png');
  assert.equal(fs.existsSync(archivo), true);

  pool.reset();
  pool.setNextResult([{ cover_path: '7/5.png' }]);
  pool.setNextResult([{ id: 5 }]);
  const respuesta = await agente.delete('/api/books/5/cover');

  assert.equal(respuesta.status, 204);
  assert.equal(fs.existsSync(archivo), false);
  assert.match(pool.llamadas[1].sql, /SET cover_path = ''/);
});

test('DELETE responde 404 para un libro ajeno', async () => {
  const agente = await iniciarSesion(OTRO);
  pool.setNextResult([]);

  const respuesta = await agente.delete('/api/books/5/cover');

  assert.equal(respuesta.status, 404);
  assert.equal(respuesta.body.error, 'Libro no encontrado');
});

test('DELETE del libro también borra su archivo de portada', async () => {
  const agente = await iniciarSesion();
  encolarSubida();
  assert.equal((await subirPortada(agente)).status, 200);
  const archivo = path.join(DIRECTORIO_PORTADAS, '7', '5.png');

  pool.reset();
  pool.setNextResult([{ id: 5, cover_path: '7/5.png' }]);
  const respuesta = await agente.delete('/api/books/5');

  assert.equal(respuesta.status, 204);
  assert.equal(fs.existsSync(archivo), false);
});
