// ============================================================
// test/unit/wishlistSchemas.test.js
// Validaciones zod de la lista de deseos: defaults, catálogo de
// géneros, prioridad 1..5, precio, fechas y listado paginado.
// ============================================================
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { wishlistItemCrear, wishlistItemActualizar, consultaWishlist } = require('../../schemas/wishlist');
const { GENEROS } = require('../../schemas/comunes');

test('wishlistItemCrear aplica defaults y recorta el título', () => {
  const item = wishlistItemCrear.parse({ title: '  Dune  ' });

  assert.equal(item.title, 'Dune');
  assert.equal(item.author, '');
  assert.equal(item.notes, '');
  assert.equal(item.priority, 3);
  assert.equal(item.price, undefined);
  assert.equal(item.genre, undefined);
});

test('wishlistItemCrear exige título y un género del catálogo', () => {
  assert.throws(() => wishlistItemCrear.parse({}), /El título es obligatorio/);
  assert.throws(() => wishlistItemCrear.parse({ title: '   ' }), /El título es obligatorio/);
  assert.throws(() => wishlistItemCrear.parse({ title: 'x'.repeat(301) }), /300 caracteres/);
  assert.throws(
    () => wishlistItemCrear.parse({ title: 'Dune', genre: 'GeneroFueraDeCatalogo' }),
    /El género debe ser uno de/
  );

  for (const genero of GENEROS) {
    assert.equal(wishlistItemCrear.parse({ title: 'Dune', genre: genero }).genre, genero);
  }
});

test('wishlistItemCrear valida prioridad 1..5 y precio numérico', () => {
  assert.equal(wishlistItemCrear.parse({ title: 'Dune', priority: '1' }).priority, 1);
  assert.equal(wishlistItemCrear.parse({ title: 'Dune', priority: 5 }).priority, 5);
  assert.throws(() => wishlistItemCrear.parse({ title: 'Dune', priority: 0 }), /entre 1 y 5/);
  assert.throws(() => wishlistItemCrear.parse({ title: 'Dune', priority: 6 }), /entre 1 y 5/);
  assert.throws(() => wishlistItemCrear.parse({ title: 'Dune', priority: 2.5 }), /número entero/);

  assert.equal(wishlistItemCrear.parse({ title: 'Dune', price: '12.50' }).price, 12.5);
  assert.equal(wishlistItemCrear.parse({ title: 'Dune', price: 0 }).price, 0);
  assert.equal(wishlistItemCrear.parse({ title: 'Dune', price: '' }).price, undefined);
  assert.equal(wishlistItemCrear.parse({ title: 'Dune', price: null }).price, null);
  assert.throws(() => wishlistItemCrear.parse({ title: 'Dune', price: -1 }), /no puede ser negativo/);
  assert.throws(() => wishlistItemCrear.parse({ title: 'Dune', price: 100000000 }), /demasiado alto/);
});

test('wishlistItemActualizar exige al menos un campo y acepta bought_at', () => {
  assert.throws(() => wishlistItemActualizar.parse({}), /al menos un campo/);

  const parcial = wishlistItemActualizar.parse({ title: 'Dune', user_id: 999, created_at: 'x' });
  assert.deepEqual(Object.keys(parcial), ['title']);

  const fecha = wishlistItemActualizar.parse({ bought_at: '2026-02-15T18:30:00.000Z' });
  assert.ok(fecha.bought_at instanceof Date);

  assert.equal(wishlistItemActualizar.parse({ bought_at: null }).bought_at, null);
  assert.equal(wishlistItemActualizar.parse({ bought_at: '' }).bought_at, undefined);
  assert.throws(() => wishlistItemActualizar.parse({ bought_at: 'ayer' }));
  assert.throws(() => wishlistItemActualizar.parse({ priority: 9 }), /entre 1 y 5/);
});

test('consultaWishlist aplica defaults y transforma bought', () => {
  const porDefecto = consultaWishlist.parse({});
  assert.equal(porDefecto.page, 1);
  assert.equal(porDefecto.limit, 20);
  assert.equal(porDefecto.sort, 'priority');
  assert.equal(porDefecto.order, 'asc');
  assert.equal(porDefecto.bought, undefined);

  assert.equal(consultaWishlist.parse({ bought: 'true' }).bought, true);
  assert.equal(consultaWishlist.parse({ bought: 'false' }).bought, false);
  assert.equal(consultaWishlist.parse({ bought: '' }).bought, undefined);
  assert.throws(() => consultaWishlist.parse({ bought: 'quizás' }), /bought debe ser true o false/);
  assert.throws(() => consultaWishlist.parse({ sort: 'updated_at' }), /sort debe ser uno de/);
  assert.throws(() => consultaWishlist.parse({ limit: 500 }), /entre 1 y 100/);
});
