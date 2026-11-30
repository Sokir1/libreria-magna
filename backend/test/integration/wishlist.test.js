// ============================================================
// test/integration/wishlist.test.js
// CRUD de la lista de deseos contra PostgreSQL real: aislamiento
// por dueño, contrato { data, meta }, validaciones y asociación
// opcional con un libro del catálogo.
//
// Requiere TEST_DATABASE_URL. Sin esa variable (por ejemplo en la
// VPS de implementación, donde no hay PostgreSQL) las suites se
// omiten solas y `npm test` sigue en verde; ver
// docs/PRUEBAS-INTEGRACION.md.
//
// E2E: la suite de navegador (test/e2e, Edge/Chromium) tampoco está
// disponible en la VPS. Los flujos de wishlist quedan cubiertos acá
// a nivel HTTP para que el coordinador agregue el recorrido visual
// en la PC cuando la suite E2E esté disponible.
// ============================================================
process.env.NODE_ENV = 'test';

const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const {
  disponible,
  motivoSkip,
  passwordPorDefecto,
  prepararSuite,
  limpiar,
  crearUsuario,
  emailUnico,
  cerrarBase,
} = require('../support/db');
const app = require('../../app');
const poolApp = require('../../config/db');
const { crearCliente } = require('../support/cliente');

const skip = motivoSkip;

before(async () => {
  if (disponible) await prepararSuite();
});

beforeEach(async () => {
  if (disponible) await limpiar();
});

after(async () => {
  await cerrarBase();
  await poolApp.end();
});

/** Crea un usuario por SQL y le abre una sesión HTTP. */
async function crearLector({ email = emailUnico('lector'), name = 'Lector de prueba', role = 'user' } = {}) {
  const usuario = await crearUsuario({ email, name, role });
  const cliente = crearCliente(app);
  const login = await cliente.iniciarSesion(email, passwordPorDefecto);
  assert.equal(login.status, 200, `no se pudo iniciar sesión como ${email}`);
  return { cliente, usuario, email };
}

/** Crea un ítem por la API y exige 201 para no encadenar errores. */
async function crearDeseo(cliente, datos) {
  const respuesta = await cliente.post('/api/wishlist', {
    title: 'El nombre del mundo es Bosque',
    author: 'Ursula K. Le Guin',
    ...datos,
  });
  assert.equal(respuesta.status, 201, JSON.stringify(respuesta.body));
  return respuesta.body.item;
}

test('wishlist exige sesión', { skip }, async () => {
  const cliente = crearCliente(app);

  const listado = await cliente.get('/api/wishlist');
  assert.equal(listado.status, 401);

  const alta = await cliente.post('/api/wishlist', { title: 'Dune' });
  assert.equal(alta.status, 401);
});

test('crear, listar, editar, marcar comprado y eliminar respetando al dueño', { skip }, async () => {
  const { cliente: clienteA, usuario: usuarioA } = await crearLector();
  const { cliente: clienteB } = await crearLector();

  const item = await crearDeseo(clienteA, {
    title: 'El nombre del mundo es Bosque',
    author: 'Ursula K. Le Guin',
    genre: 'Ciencia ficción',
    priority: 1,
    price: 18990.5,
    notes: 'Edición de bolsillo',
    user_id: 999999,
  });

  assert.equal(item.user_id, usuarioA.id);
  assert.notEqual(item.user_id, 999999);
  assert.equal(item.title, 'El nombre del mundo es Bosque');
  assert.equal(item.priority, 1);
  assert.equal(item.price, 18990.5);
  assert.equal(item.bought_at, null);

  const listadoA = await clienteA.get('/api/wishlist?bought=false');
  assert.equal(listadoA.status, 200);
  assert.deepEqual(Object.keys(listadoA.body).sort(), ['data', 'meta']);
  assert.equal(listadoA.body.data.length, 1);
  assert.equal(listadoA.body.meta.total, 1);
  assert.equal(listadoA.body.data[0].id, item.id);

  // B no ve ni puede tocar el ítem de A: 404, no 403.
  const listadoB = await clienteB.get('/api/wishlist');
  assert.equal(listadoB.status, 200);
  assert.equal(listadoB.body.data.length, 0);
  assert.equal(listadoB.body.meta.total, 0);

  const edicionAjena = await clienteB.put(`/api/wishlist/${item.id}`, { title: 'Secuestrado' });
  assert.equal(edicionAjena.status, 404);

  const bajaAjena = await clienteB.delete(`/api/wishlist/${item.id}`);
  assert.equal(bajaAjena.status, 404);

  const edicion = await clienteA.put(`/api/wishlist/${item.id}`, {
    title: 'Los desposeídos',
    priority: 2,
    bought_at: '2026-02-15T18:30:00.000Z',
  });
  assert.equal(edicion.status, 200);
  assert.equal(edicion.body.item.title, 'Los desposeídos');
  assert.equal(edicion.body.item.priority, 2);
  assert.ok(edicion.body.item.bought_at);

  const pendientes = await clienteA.get('/api/wishlist?bought=false');
  assert.equal(pendientes.body.meta.total, 0);

  const comprados = await clienteA.get('/api/wishlist?bought=true');
  assert.equal(comprados.body.meta.total, 1);
  assert.equal(comprados.body.data[0].id, item.id);

  const reabrir = await clienteA.put(`/api/wishlist/${item.id}`, { bought_at: null });
  assert.equal(reabrir.status, 200);
  assert.equal(reabrir.body.item.bought_at, null);

  const baja = await clienteA.delete(`/api/wishlist/${item.id}`);
  assert.equal(baja.status, 204);
  assert.equal(baja.text || '', '');

  const final = await clienteA.get('/api/wishlist');
  assert.equal(final.body.meta.total, 0);
});

test('wishlist valida body y query con zod', { skip }, async () => {
  const { cliente } = await crearLector();

  const sinTitulo = await cliente.post('/api/wishlist', { author: 'Anónimo' });
  assert.equal(sinTitulo.status, 400);
  assert.equal(sinTitulo.body.error, 'Datos inválidos');

  const generoInvalido = await cliente.post('/api/wishlist', {
    title: 'Dune',
    genre: 'GeneroFueraDeCatalogo',
  });
  assert.equal(generoInvalido.status, 400);

  const prioridadInvalida = await cliente.post('/api/wishlist', { title: 'Dune', priority: 6 });
  assert.equal(prioridadInvalida.status, 400);

  const precioInvalido = await cliente.post('/api/wishlist', { title: 'Dune', price: -1 });
  assert.equal(precioInvalido.status, 400);

  const item = await crearDeseo(cliente, { title: 'Dune' });
  const edicionVacia = await cliente.put(`/api/wishlist/${item.id}`, {});
  assert.equal(edicionVacia.status, 400);

  const limiteInvalido = await cliente.get('/api/wishlist?limit=500');
  assert.equal(limiteInvalido.status, 400);

  const ordenInvalido = await cliente.get('/api/wishlist?sort=title%3BDROP%20TABLE');
  assert.equal(ordenInvalido.status, 400);
});

test('book_id debe pertenecer al mismo usuario', { skip }, async () => {
  const { cliente: clienteA } = await crearLector();
  const { cliente: clienteB } = await crearLector();

  const libro = await clienteA.post('/api/books', { title: 'Dune', author: 'Frank Herbert' });
  assert.equal(libro.status, 201);

  const conLibro = await crearDeseo(clienteA, { title: 'Dune', book_id: libro.body.book.id });
  assert.equal(conLibro.book_id, libro.body.book.id);

  const ajeno = await clienteB.post('/api/wishlist', {
    title: 'Dune',
    book_id: libro.body.book.id,
  });
  assert.equal(ajeno.status, 400);

  const inexistente = await clienteA.post('/api/wishlist', { title: 'Dune', book_id: 999999 });
  assert.equal(inexistente.status, 400);

  const desvincular = await clienteA.put(`/api/wishlist/${conLibro.id}`, { book_id: null });
  assert.equal(desvincular.status, 200);
  assert.equal(desvincular.body.item.book_id, null);

  const ajenoAlEditar = await clienteB.put(`/api/wishlist/${conLibro.id}`, { title: 'Secuestrado' });
  assert.equal(ajenoAlEditar.status, 404);
});

test('wishlist pagina y ordena por prioridad', { skip }, async () => {
  const { cliente } = await crearLector();

  await crearDeseo(cliente, { title: 'Prioridad 5', priority: 5 });
  await crearDeseo(cliente, { title: 'Prioridad 1', priority: 1 });
  await crearDeseo(cliente, { title: 'Prioridad 3', priority: 3 });

  const primera = await cliente.get('/api/wishlist?limit=2&bought=false');
  assert.equal(primera.status, 200);
  assert.equal(primera.body.data.length, 2);
  assert.deepEqual(primera.body.meta, { page: 1, limit: 2, total: 3, totalPages: 2 });
  assert.equal(primera.body.data[0].title, 'Prioridad 1');
  assert.equal(primera.body.data[1].title, 'Prioridad 3');

  const segunda = await cliente.get('/api/wishlist?page=2&limit=2&bought=false');
  assert.equal(segunda.body.data.length, 1);
  assert.equal(segunda.body.data[0].title, 'Prioridad 5');

  const descendente = await cliente.get('/api/wishlist?sort=priority&order=desc');
  assert.equal(descendente.body.data[0].title, 'Prioridad 5');

  const busqueda = await cliente.get('/api/wishlist?q=prioridad%201');
  assert.equal(busqueda.body.meta.total, 1);
  assert.equal(busqueda.body.data[0].title, 'Prioridad 1');
});
