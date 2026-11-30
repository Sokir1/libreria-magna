// ============================================================
// test/unit/wishlistController.test.js
// Pruebas unitarias de wishlistController con el servicio
// sustituido por mocks. Cubren la traducción a HTTP, el contrato
// { data, meta } y las respuestas 404/400. El 401 se comprueba
// contra las rutas reales, sin base de datos: requireAuth corta
// antes de cualquier consulta.
// ============================================================
'use strict';

process.env.SESSION_SECRET = 'secreto-de-pruebas-unitarias-con-mas-de-32-caracteres';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const app = require('../../app');
const pool = require('../../config/db');
const wishlistController = require('../../controllers/wishlistController');
const wishlistService = require('../../services/wishlistService');

const USUARIO = { id: 7, role: 'user' };

function crearRes() {
  const res = {
    statusCode: 200,
    cuerpo: undefined,
    cabeceras: {},
    headers: {},
    status(codigo) {
      res.statusCode = codigo;
      return res;
    },
    json(cuerpo) {
      res.cuerpo = cuerpo;
      return res;
    },
    end() {
      res.terminado = true;
      return res;
    },
    set(nombre, valor) {
      res.headers[nombre] = valor;
      return res;
    },
    setHeader(nombre, valor) {
      res.cabeceras[nombre] = valor;
      return res;
    },
  };
  return res;
}

function crearReq({ query = {}, params = {}, body = {}, user = USUARIO } = {}) {
  return {
    query,
    params,
    body,
    session: { user },
    id: 'req-unit',
  };
}

after(async () => {
  await pool.end();
});

// ------------------------------------------------------------
// Listado
// ------------------------------------------------------------
test('getWishlist responde exactamente { data, meta } con el contrato de paginación', async (t) => {
  const llamada = t.mock.method(wishlistService, 'getWishlist', async () => ({
    rows: [{ id: 1, title: 'Dune' }],
    total: 6,
  }));
  const res = crearRes();

  await wishlistController.getWishlist(
    crearReq({
      query: { page: 2, limit: 5, q: 'dune', bought: true, sort: 'title', order: 'desc' },
    }),
    res
  );

  assert.deepEqual(llamada.mock.calls[0].arguments[0], {
    userId: USUARIO.id,
    page: 2,
    limit: 5,
    q: 'dune',
    bought: true,
    sort: 'title',
    order: 'desc',
  });
  assert.deepEqual(res.cuerpo, {
    data: [{ id: 1, title: 'Dune' }],
    meta: { page: 2, limit: 5, total: 6, totalPages: 2 },
  });
  assert.equal(res.cuerpo.books, undefined, 'la lista de deseos no expone el alias books');
  assert.equal(res.cuerpo.wishlist, undefined, 'no se agrega un alias nuevo sin contrato');
});

// ------------------------------------------------------------
// Alta, edición y baja
// ------------------------------------------------------------
test('createItem responde 201 y usa el usuario de la sesión', async (t) => {
  const crear = t.mock.method(wishlistService, 'createWishlistItem', async ({ userId }) => ({
    id: 3,
    title: 'Dune',
    user_id: userId,
  }));
  const res = crearRes();

  await wishlistController.createItem(crearReq({ body: { title: 'Dune', user_id: 999, priority: 1 } }), res);

  assert.equal(res.statusCode, 201);
  assert.equal(res.cuerpo.message, wishlistController.MENSAJE_AGREGADO);
  assert.deepEqual(res.cuerpo.item, { id: 3, title: 'Dune', user_id: USUARIO.id });
  assert.equal(crear.mock.calls[0].arguments[0].userId, USUARIO.id);
});

test('createItem traduce un book_id ajeno a 400', async (t) => {
  t.mock.method(wishlistService, 'createWishlistItem', async () => {
    const error = new Error('El libro asociado no existe o no pertenece al usuario');
    error.code = 'WISHLIST_BOOK_INVALID';
    error.status = 400;
    throw error;
  });
  const res = crearRes();

  await wishlistController.createItem(crearReq({ body: { title: 'Dune', book_id: 99 } }), res);

  assert.equal(res.statusCode, 400);
  assert.match(res.cuerpo.error, /libro asociado/);
});

test('createItem traduce el error 22001 a 400', async (t) => {
  t.mock.method(wishlistService, 'createWishlistItem', async () => {
    const error = new Error('valor demasiado largo');
    error.code = '22001';
    throw error;
  });
  const res = crearRes();

  await wishlistController.createItem(crearReq({ body: { title: 'Dune' } }), res);

  assert.equal(res.statusCode, 400);
  assert.match(res.cuerpo.error, /largo permitido/);
});

test('updateItem responde 404 cuando el ítem es de otro usuario o no existe', async (t) => {
  const actualizar = t.mock.method(wishlistService, 'updateWishlistItem', async () => null);
  const res = crearRes();

  await wishlistController.updateItem(crearReq({ params: { id: 5 }, body: { title: 'X' } }), res);

  assert.equal(res.statusCode, 404);
  assert.equal(res.cuerpo.error, wishlistController.MENSAJE_NO_ENCONTRADO);
  assert.deepEqual(actualizar.mock.calls[0].arguments, [5, { userId: USUARIO.id, datos: { title: 'X' } }]);
});

test('updateItem responde 200 con el ítem actualizado', async (t) => {
  t.mock.method(wishlistService, 'updateWishlistItem', async () => ({
    id: 5,
    title: 'Dune',
    bought_at: '2026-02-15T18:30:00.000Z',
  }));
  const res = crearRes();

  await wishlistController.updateItem(
    crearReq({ params: { id: 5 }, body: { bought_at: '2026-02-15T18:30:00.000Z' } }),
    res
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.cuerpo.message, wishlistController.MENSAJE_ACTUALIZADO);
  assert.equal(res.cuerpo.item.id, 5);
});

test('deleteItem responde 404 para un ítem ajeno y 204 al eliminarlo', async (t) => {
  const eliminar = t.mock.method(wishlistService, 'deleteWishlistItem', async () => null);
  const resAjena = crearRes();

  await wishlistController.deleteItem(crearReq({ params: { id: 5 } }), resAjena);

  assert.equal(resAjena.statusCode, 404);
  assert.equal(resAjena.cuerpo.error, wishlistController.MENSAJE_NO_ENCONTRADO);
  assert.deepEqual(eliminar.mock.calls[0].arguments, [5, { userId: USUARIO.id }]);

  eliminar.mock.mockImplementation(async () => ({ id: 5 }));
  const resOk = crearRes();

  await wishlistController.deleteItem(crearReq({ params: { id: 5 } }), resOk);

  assert.equal(resOk.statusCode, 204);
  assert.equal(resOk.terminado, true);
  assert.equal(resOk.cuerpo, undefined);
});

// ------------------------------------------------------------
// Rutas reales sin sesión
// ------------------------------------------------------------
test('las rutas de wishlist responden 401 sin sesión', async () => {
  await request(app).get('/api/wishlist').expect(401);
  await request(app).post('/api/wishlist').send({ title: 'Dune' }).expect(401);
  await request(app).put('/api/wishlist/1').send({ title: 'Dune' }).expect(401);
  await request(app).delete('/api/wishlist/1').expect(401);
});

test('wishlist corta con 401 antes de validar la query', async () => {
  // Con sesión la validación respondería 400; sin sesión requireAuth gana
  // con 401, que es el comportamiento esperado del repositorio.
  await request(app).get('/api/wishlist?limit=500').expect(401);
});
