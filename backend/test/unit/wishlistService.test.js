// ============================================================
// test/unit/wishlistService.test.js
// Pruebas del servicio de la lista de deseos contra
// test/helpers/fakePool.js. No se abre ninguna conexión real:
// cada consulta queda registrada.
// ============================================================
'use strict';

// config/env.js exige SESSION_SECRET al importarse (vía config/db.js).
process.env.SESSION_SECRET = 'secreto-de-pruebas-unitarias-con-mas-de-32-caracteres';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { crearFakePool } = require('../helpers/fakePool');
const db = require('../../config/db');
const wishlistService = require('../../services/wishlistService');

let pool;

beforeEach(() => {
  pool = crearFakePool();
  db.setPoolForTests(pool);
});

afterEach(() => {
  db.resetPoolForTests();
});

// ------------------------------------------------------------
// Listado paginado
// ------------------------------------------------------------
test('getWishlist pagina por usuario y ordena por prioridad ascendente por defecto', async () => {
  pool.setNextResult([{ total: 12 }]);
  pool.setNextResult([{ id: 1, title: 'Dune', priority: 1, price: '1500.50' }]);

  const resultado = await wishlistService.getWishlist({ userId: 7, page: 2, limit: 5 });

  assert.equal(pool.llamadas.length, 2);
  const [consultaTotal, consultaFilas] = pool.llamadas;

  assert.match(consultaTotal.sql, /SELECT COUNT\(\*\)::int AS total FROM wishlist_items w/);
  assert.match(consultaTotal.sql, /WHERE w\.user_id = \$1/);
  assert.deepEqual(consultaTotal.params, [7]);

  assert.match(consultaFilas.sql, /ORDER BY w\.priority ASC, w\.id ASC/);
  assert.match(consultaFilas.sql, /LIMIT \$2 OFFSET \$3/);
  assert.deepEqual(consultaFilas.params, [7, 5, 5]);

  assert.deepEqual(resultado, {
    rows: [{ id: 1, title: 'Dune', priority: 1, price: 1500.5 }],
    total: 12,
    page: 2,
    limit: 5,
  });
});

test('getWishlist filtra pendientes/comprados y escapa % y _ en la búsqueda', async () => {
  pool.setNextResult([{ total: 1 }]);
  pool.setNextResult([{ id: 4 }]);

  await wishlistService.getWishlist({ userId: 4, bought: false, q: '50%_off' });

  const [consultaTotal, consultaFilas] = pool.llamadas;

  assert.match(
    consultaTotal.sql,
    /w\.user_id = \$1 AND w\.bought_at IS NULL AND \(w\.title ILIKE \$2 ESCAPE '\\' OR w\.author ILIKE \$2 ESCAPE '\\'\)/
  );
  assert.deepEqual(consultaTotal.params, [4, '%50\\%\\_off%']);
  assert.deepEqual(consultaFilas.params, [4, '%50\\%\\_off%', 20, 0]);
  assert.ok(!consultaFilas.sql.includes('50%_off'), 'el texto buscado no debe concatenarse');

  pool.reset();
  pool.setNextResult([{ total: 0 }]);
  pool.setNextResult([]);
  await wishlistService.getWishlist({ userId: 4, bought: true });
  assert.match(pool.llamadas[0].sql, /w\.bought_at IS NOT NULL/);
});

test('getWishlist no interpola sort ni order: usa la lista blanca', async () => {
  pool.setNextResult([{ total: 0 }]);
  pool.setNextResult([]);

  await wishlistService.getWishlist({
    userId: 1,
    sort: 'title; DROP TABLE wishlist_items; --',
    order: 'asc; DROP TABLE users; --',
  });

  const consultaFilas = pool.llamadas[1];
  assert.match(consultaFilas.sql, /ORDER BY w\.priority ASC, w\.id ASC/);
  assert.ok(!consultaFilas.sql.includes('DROP TABLE'));
  assert.ok(!consultaFilas.sql.includes('title;'));
});

test('getWishlist ignora claves heredadas del prototipo al elegir la columna de orden', async () => {
  for (const sort of ['__proto__', 'constructor', 'toString']) {
    pool.reset();
    pool.setNextResult([{ total: 0 }]);
    pool.setNextResult([]);

    await wishlistService.getWishlist({ userId: 1, sort });

    assert.match(
      pool.llamadas[1].sql,
      /ORDER BY w\.priority ASC, w\.id ASC/,
      `sort=${sort} no debería llegar al SQL`
    );
  }
});

test('getWishlist acepta orden descendente sobre una columna permitida', async () => {
  pool.setNextResult([{ total: 0 }]);
  pool.setNextResult([]);

  await wishlistService.getWishlist({ userId: 2, sort: 'created_at', order: 'desc' });

  assert.match(pool.llamadas[1].sql, /ORDER BY w\.created_at DESC, w\.id DESC/);
});

// ------------------------------------------------------------
// Alta
// ------------------------------------------------------------
test('createWishlistItem aplica defaults y parametriza todos los campos', async () => {
  pool.setNextResult([{ id: 1, title: 'Dune', price: null }]);

  const item = await wishlistService.createWishlistItem({ title: 'Dune', userId: 3 });

  assert.deepEqual(item, { id: 1, title: 'Dune', price: null });
  assert.match(
    pool.llamadas[0].sql,
    /INSERT INTO wishlist_items\s+\(title, author, genre, priority, price, notes, book_id, user_id\)/
  );
  assert.match(pool.llamadas[0].sql, /VALUES \(\$1, \$2, \$3, \$4, \$5, \$6, \$7, \$8\)/);
  assert.deepEqual(pool.llamadas[0].params, ['Dune', '', null, 3, null, '', null, 3]);
});

test('createWishlistItem respeta los valores enviados y normaliza el precio', async () => {
  pool.setNextResult([
    {
      id: 2,
      title: 'Dune',
      author: 'Frank Herbert',
      genre: 'Ciencia ficción',
      priority: 1,
      price: '12000.50',
      notes: 'Edición de bolsillo',
      book_id: null,
    },
  ]);

  const item = await wishlistService.createWishlistItem({
    title: 'Dune',
    author: 'Frank Herbert',
    genre: 'Ciencia ficción',
    priority: 1,
    price: '12000.50',
    notes: 'Edición de bolsillo',
    userId: 3,
  });

  assert.deepEqual(pool.llamadas[0].params, [
    'Dune',
    'Frank Herbert',
    'Ciencia ficción',
    1,
    '12000.50',
    'Edición de bolsillo',
    null,
    3,
  ]);
  assert.equal(item.price, 12000.5);
});

test('createWishlistItem valida que el book_id pertenezca al usuario', async () => {
  pool.setNextResult([{ id: 9 }]);
  pool.setNextResult([{ id: 1, book_id: 9 }]);

  await wishlistService.createWishlistItem({ title: 'Dune', book_id: 9, userId: 3 });

  assert.equal(pool.llamadas.length, 2);
  assert.deepEqual(pool.llamadas[0].params, [9, 3]);
  assert.match(pool.llamadas[0].sql, /FROM books WHERE id = \$1 AND user_id = \$2/);
});

test('createWishlistItem rechaza un book_id ajeno sin insertar', async () => {
  pool.setNextResult([]);

  await assert.rejects(
    () => wishlistService.createWishlistItem({ title: 'Dune', book_id: 9, userId: 3 }),
    (error) => {
      assert.equal(error.code, 'WISHLIST_BOOK_INVALID');
      assert.equal(error.status, 400);
      return true;
    }
  );

  assert.equal(pool.llamadas.length, 1);
  assert.ok(!pool.llamadas.some((llamada) => llamada.sql.startsWith('INSERT')));
});

// ------------------------------------------------------------
// Edición
// ------------------------------------------------------------
test('updateWishlistItem incluye user_id en el WHERE y devuelve null cuando no hay filas', async () => {
  pool.setNextResult([]);

  const resultado = await wishlistService.updateWishlistItem(5, {
    userId: 9,
    datos: { title: 'Nuevo título', priority: 2 },
  });

  assert.equal(resultado, null);
  assert.equal(pool.llamadas.length, 1);
  assert.match(pool.llamadas[0].sql, /UPDATE wishlist_items/);
  assert.match(pool.llamadas[0].sql, /SET title = \$1, priority = \$2/);
  assert.match(pool.llamadas[0].sql, /WHERE id = \$3 AND user_id = \$4/);
  assert.match(pool.llamadas[0].sql, /RETURNING \*/);
  assert.deepEqual(pool.llamadas[0].params, ['Nuevo título', 2, 5, 9]);
});

test('updateWishlistItem no consulta si no hay datos y descarta campos ajenos', async () => {
  const sinDatos = await wishlistService.updateWishlistItem(5, { userId: 9, datos: {} });
  assert.equal(sinDatos, null);
  assert.equal(pool.llamadas.length, 0);

  pool.setNextResult([]);
  await wishlistService.updateWishlistItem(5, {
    userId: 9,
    datos: { title: 'Solo el título', user_id: 999, created_at: '2020-01-01' },
  });

  assert.match(pool.llamadas[0].sql, /SET title = \$1/);
  assert.deepEqual(pool.llamadas[0].params, ['Solo el título', 5, 9]);
});

test('updateWishlistItem marca comprado y puede volver a pendiente', async () => {
  const fecha = new Date('2026-02-15T18:30:00.000Z');
  pool.setNextResult([{ id: 5, bought_at: fecha }]);

  const item = await wishlistService.updateWishlistItem(5, {
    userId: 9,
    datos: { bought_at: fecha },
  });

  assert.deepEqual(pool.llamadas[0].params, [fecha, 5, 9]);
  assert.equal(item.bought_at, fecha);

  pool.reset();
  pool.setNextResult([{ id: 5, bought_at: null }]);
  await wishlistService.updateWishlistItem(5, { userId: 9, datos: { bought_at: null } });
  assert.deepEqual(pool.llamadas[0].params, [null, 5, 9]);
});

test('updateWishlistItem valida el book_id antes de actualizar', async () => {
  pool.setNextResult([]);

  await assert.rejects(
    () => wishlistService.updateWishlistItem(5, { userId: 9, datos: { book_id: 77 } }),
    /no pertenece al usuario/
  );

  assert.equal(pool.llamadas.length, 1);
  assert.ok(!pool.llamadas.some((llamada) => llamada.sql.startsWith('UPDATE')));
});

// ------------------------------------------------------------
// Baja y errores
// ------------------------------------------------------------
test('deleteWishlistItem comprueba la propiedad y devuelve null sin filas', async () => {
  pool.setNextResult([]);

  const resultado = await wishlistService.deleteWishlistItem(5, { userId: 9 });

  assert.equal(resultado, null);
  assert.match(
    pool.llamadas[0].sql,
    /DELETE FROM wishlist_items\s+WHERE id = \$1 AND user_id = \$2\s+RETURNING id/
  );
  assert.deepEqual(pool.llamadas[0].params, [5, 9]);
});

test('los errores del pool se propagan sin silenciarse', async () => {
  pool.setQueryHandler(async () => {
    throw new Error('conexión perdida');
  });

  await assert.rejects(() => wishlistService.getWishlist({ userId: 1 }), /conexión perdida/);
  await assert.rejects(
    () => wishlistService.createWishlistItem({ title: 'Dune', userId: 1 }),
    /conexión perdida/
  );
  await assert.rejects(
    () => wishlistService.updateWishlistItem(1, { userId: 1, datos: { title: 'X' } }),
    /conexión perdida/
  );
  await assert.rejects(() => wishlistService.deleteWishlistItem(1, { userId: 1 }), /conexión perdida/);
});
