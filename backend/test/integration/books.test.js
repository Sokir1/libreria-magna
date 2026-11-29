// ============================================================
// test/integration/books.test.js
// CRUD de libros con dos usuarios reales: aislamiento por dueño,
// paginación, búsqueda, filtros, estadísticas y orden inválido.
//
// Cada test limpia la base en beforeEach y usa emails únicos.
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

/** Crea un libro por la API y exige 201 para no encadenar errores. */
async function crearLibro(cliente, datos) {
  const respuesta = await cliente.post('/api/books', {
    title: 'Libro de prueba',
    author: 'Autor de prueba',
    ...datos,
  });
  assert.equal(respuesta.status, 201, JSON.stringify(respuesta.body));
  return respuesta.body.book;
}

test('crear libro usa el user_id de la sesión e ignora el del body', { skip }, async () => {
  const { cliente, usuario } = await crearLector();

  const respuesta = await cliente.post('/api/books', {
    title: 'Cien años de soledad',
    author: 'Gabriel García Márquez',
    genre: 'Ficción',
    status: 'leyendo',
    rating: 4,
    notes: 'Relectura',
    user_id: 999999,
  });

  assert.equal(respuesta.status, 201);
  assert.equal(respuesta.body.message, 'Libro agregado');
  assert.equal(respuesta.body.book.user_id, usuario.id);
  assert.notEqual(respuesta.body.book.user_id, 999999);

  const lectura = await cliente.get(`/api/books/${respuesta.body.book.id}`);
  assert.equal(lectura.status, 200);
  assert.equal(lectura.body.book.title, 'Cien años de soledad');
  assert.equal(lectura.body.book.owner_name, 'Lector de prueba');
});

test('PUT propio actualiza solo los campos enviados', { skip }, async () => {
  const { cliente } = await crearLector();
  const libro = await crearLibro(cliente, {
    title: 'Título original',
    author: 'Autora original',
    status: 'por_leer',
    rating: 1,
    notes: 'Nota original',
  });

  const respuesta = await cliente.put(`/api/books/${libro.id}`, { status: 'leido', rating: 5 });

  assert.equal(respuesta.status, 200);
  assert.equal(respuesta.body.message, 'Libro actualizado');
  assert.equal(respuesta.body.book.status, 'leido');
  assert.equal(respuesta.body.book.rating, 5);
  assert.equal(respuesta.body.book.title, 'Título original');
  assert.equal(respuesta.body.book.author, 'Autora original');
  assert.equal(respuesta.body.book.notes, 'Nota original');
});

test('listado pagina con page y limit y devuelve meta correcta', { skip }, async () => {
  const { cliente } = await crearLector();

  for (let indice = 1; indice <= 7; indice += 1) {
    await crearLibro(cliente, { title: `Libro ${indice}`, author: `Autor ${indice}` });
  }

  const primeraPagina = await cliente.get('/api/books?page=1&limit=5');
  assert.equal(primeraPagina.status, 200);
  assert.equal(primeraPagina.body.data.length, 5);
  assert.deepEqual(primeraPagina.body.meta, {
    page: 1,
    limit: 5,
    total: 7,
    totalPages: 2,
  });

  const segundaPagina = await cliente.get('/api/books?page=2&limit=5');
  assert.equal(segundaPagina.status, 200);
  assert.equal(segundaPagina.body.data.length, 2);
  assert.deepEqual(segundaPagina.body.meta, {
    page: 2,
    limit: 5,
    total: 7,
    totalPages: 2,
  });
});

test('búsqueda por q filtra por título y autor sin distinguir mayúsculas', { skip }, async () => {
  const { cliente } = await crearLector();
  await crearLibro(cliente, { title: 'Cien años de soledad', author: 'Gabriel García Márquez' });
  await crearLibro(cliente, { title: 'Rayuela', author: 'Julio Cortázar' });
  await crearLibro(cliente, { title: 'El túnel', author: 'Ernesto Sabato' });

  const porTitulo = await cliente.get('/api/books?q=RAYUELA');
  assert.equal(porTitulo.status, 200);
  assert.equal(porTitulo.body.data.length, 1);
  assert.equal(porTitulo.body.data[0].title, 'Rayuela');
  assert.equal(porTitulo.body.meta.total, 1);

  const porAutor = await cliente.get('/api/books?q=sabato');
  assert.equal(porAutor.status, 200);
  assert.equal(porAutor.body.data.length, 1);
  assert.equal(porAutor.body.data[0].title, 'El túnel');
});

test('filtro status=leido devuelve solo los libros leídos', { skip }, async () => {
  const { cliente } = await crearLector();
  await crearLibro(cliente, { title: 'Leído 1', status: 'leido' });
  await crearLibro(cliente, { title: 'Leyendo 1', status: 'leyendo' });
  await crearLibro(cliente, { title: 'Leído 2', status: 'leido' });

  const respuesta = await cliente.get('/api/books?status=leido');

  assert.equal(respuesta.status, 200);
  assert.equal(respuesta.body.data.length, 2);
  assert.equal(respuesta.body.meta.total, 2);
  assert.ok(respuesta.body.data.every((libro) => libro.status === 'leido'));
});

test('el listado no mezcla libros de dos usuarios', { skip }, async () => {
  const ana = await crearLector({ email: emailUnico('ana') });
  const beto = await crearLector({ email: emailUnico('beto') });

  await crearLibro(ana.cliente, { title: 'De Ana 1' });
  await crearLibro(ana.cliente, { title: 'De Ana 2' });
  await crearLibro(beto.cliente, { title: 'De Beto' });

  const listaAna = await ana.cliente.get('/api/books');
  assert.equal(listaAna.status, 200);
  assert.equal(listaAna.body.meta.total, 2);
  assert.ok(listaAna.body.data.every((libro) => libro.user_id === ana.usuario.id));

  const listaBeto = await beto.cliente.get('/api/books');
  assert.equal(listaBeto.status, 200);
  assert.equal(listaBeto.body.meta.total, 1);
  assert.equal(listaBeto.body.data[0].user_id, beto.usuario.id);
});

test('leer el libro de otro usuario responde 404, no 403', { skip }, async () => {
  const ana = await crearLector({ email: emailUnico('ana') });
  const beto = await crearLector({ email: emailUnico('beto') });
  const libro = await crearLibro(ana.cliente, { title: 'Privado de Ana' });

  const respuesta = await beto.cliente.get(`/api/books/${libro.id}`);

  assert.equal(respuesta.status, 404);
  assert.equal(respuesta.body.error, 'Libro no encontrado');
  assert.equal((await ana.cliente.get(`/api/books/${libro.id}`)).status, 200);
});

test('editar el libro de otro usuario responde 404 y no lo modifica', { skip }, async () => {
  const ana = await crearLector({ email: emailUnico('ana') });
  const beto = await crearLector({ email: emailUnico('beto') });
  const libro = await crearLibro(ana.cliente, { title: 'Título original' });

  const respuesta = await beto.cliente.put(`/api/books/${libro.id}`, { title: 'Secuestrado' });

  assert.equal(respuesta.status, 404);
  assert.equal(respuesta.body.error, 'Libro no encontrado');

  const sigue = await ana.cliente.get(`/api/books/${libro.id}`);
  assert.equal(sigue.status, 200);
  assert.equal(sigue.body.book.title, 'Título original');
});

test('borrar el libro de otro usuario responde 404 y no lo elimina', { skip }, async () => {
  const ana = await crearLector({ email: emailUnico('ana') });
  const beto = await crearLector({ email: emailUnico('beto') });
  const libro = await crearLibro(ana.cliente, { title: 'No me borres' });

  const respuesta = await beto.cliente.delete(`/api/books/${libro.id}`);

  assert.equal(respuesta.status, 404);
  assert.equal(respuesta.body.error, 'Libro no encontrado');
  assert.equal((await ana.cliente.get(`/api/books/${libro.id}`)).status, 200);
});

test('DELETE del libro propio lo elimina y luego responde 404', { skip }, async () => {
  const { cliente } = await crearLector();
  const libro = await crearLibro(cliente, { title: 'Para borrar' });

  const respuesta = await cliente.delete(`/api/books/${libro.id}`);

  // TODO(bug): la consigna de esta tarea espera 204 sin cuerpo. El contrato
  // vigente (docs/API.md:453) y bookController.js:123 responden 200 con
  // { message }. Se documenta el comportamiento actual; el controlador
  // pertenece a otra tarea y no se modifica.
  assert.equal(respuesta.status, 200);
  assert.equal(respuesta.body.message, 'Libro eliminado');

  const despues = await cliente.get(`/api/books/${libro.id}`);
  assert.equal(despues.status, 404);
});

test('stats cuenta estados y promedio después de crear y actualizar', { skip }, async () => {
  const { cliente } = await crearLector();
  await crearLibro(cliente, { title: 'Leído', status: 'leido', rating: 4 });
  const leyendo = await crearLibro(cliente, { title: 'Leyendo', status: 'leyendo', rating: 5 });
  await crearLibro(cliente, { title: 'Por leer', status: 'por_leer', rating: 0 });

  const inicial = await cliente.get('/api/books/stats');
  assert.equal(inicial.status, 200);
  assert.deepEqual(inicial.body.stats, {
    total: 3,
    leidos: 1,
    leyendo: 1,
    por_leer: 1,
    abandonados: 0,
    promedio_rating: '4.5',
  });

  const actualizado = await cliente.put(`/api/books/${leyendo.id}`, { status: 'leido' });
  assert.equal(actualizado.status, 200);

  const final = await cliente.get('/api/books/stats');
  assert.equal(final.status, 200);
  assert.deepEqual(final.body.stats, {
    total: 3,
    leidos: 2,
    leyendo: 0,
    por_leer: 1,
    abandonados: 0,
    promedio_rating: '4.5',
  });
});

test('sort inválido no produce 500 ni inyección SQL', { skip }, async () => {
  const { cliente } = await crearLector();
  await crearLibro(cliente, { title: 'Libro válido' });

  const respuesta = await cliente.get(`/api/books?sort=${encodeURIComponent(';DROP')}`);

  // TODO(bug): la consigna de esta tarea espera que un sort inválido caiga al
  // orden por defecto. El contrato vigente (docs/API.md:295) y
  // schemas/books.js:94 responden 400 antes de llegar a la lista blanca de
  // bookService. Se documenta el comportamiento actual: lo importante es que
  // no hay 500 ni SQL inyectado.
  assert.notEqual(respuesta.status, 500);
  assert.equal(respuesta.status, 400);
  assert.equal(respuesta.body.error, 'Datos inválidos');
  assert.ok(respuesta.body.detalles.some((detalle) => detalle.campo === 'sort'));

  const lista = await cliente.get('/api/books');
  assert.equal(lista.status, 200);
  assert.equal(lista.body.meta.total, 1);
});
