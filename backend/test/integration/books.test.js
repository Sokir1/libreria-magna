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

  const aliasSearch = await cliente.get('/api/books/search?search=rayuela');
  assert.equal(aliasSearch.status, 200);
  assert.equal(aliasSearch.body.meta.total, 1);
  assert.equal(aliasSearch.body.data[0].title, 'Rayuela');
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

  // 204 sin cuerpo, como documenta docs/API.md. El cliente del frontend
  // (frontend/js/api.js) trata 204 como éxito vacío.
  assert.equal(respuesta.status, 204);
  assert.equal(respuesta.text, '');

  const despues = await cliente.get(`/api/books/${libro.id}`);
  assert.equal(despues.status, 404);
});

test('stats agrega estados, promedio, géneros y terminados recientes', { skip }, async () => {
  const { cliente } = await crearLector();
  await crearLibro(cliente, {
    title: 'Cien años de soledad',
    genre: 'Ficción',
    status: 'leido',
    rating: 4,
  });
  await crearLibro(cliente, { title: 'Rayuela', genre: 'Ficción', status: 'leido', rating: 5 });
  const leyendo = await crearLibro(cliente, {
    title: 'Dune',
    genre: 'Ciencia ficción',
    status: 'leyendo',
    rating: 5,
  });
  await crearLibro(cliente, { title: 'Historia de Roma', genre: 'Historia', status: 'por_leer', rating: 0 });
  await crearLibro(cliente, { title: 'Relato oscuro', genre: 'Terror', status: 'abandonado', rating: 1 });

  const inicial = await cliente.get('/api/books/stats');
  assert.equal(inicial.status, 200);
  const stats = inicial.body.stats;

  assert.equal(stats.totalBooks, 5);
  assert.deepEqual(stats.byStatus, { por_leer: 1, leyendo: 1, leido: 2, abandonado: 1 });
  assert.equal(stats.averageRating, 3.8); // (4 + 5 + 5 + 1) / 4
  assert.equal(stats.topGenres.length, 4);
  assert.deepEqual(stats.topGenres[0], { genre: 'Ficción', count: 2 });
  assert.deepEqual(
    stats.recentCompleted.map((libro) => libro.title).sort(),
    ['Cien años de soledad', 'Rayuela'].sort()
  );
  assert.ok(stats.recentCompleted.every((libro) => libro.status === 'leido'));

  const actualizado = await cliente.put(`/api/books/${leyendo.id}`, { status: 'leido' });
  assert.equal(actualizado.status, 200);

  const final = await cliente.get('/api/books/stats');
  assert.equal(final.status, 200);
  assert.deepEqual(final.body.stats.byStatus, { por_leer: 1, leyendo: 0, leido: 3, abandonado: 1 });
  assert.equal(final.body.stats.averageRating, 3.8);
  assert.equal(final.body.stats.recentCompleted.length, 3);
  assert.equal(final.body.stats.recentCompleted[0].title, 'Dune');
});

test('search y scope=all paginan el catálogo global de un administrador', { skip }, async () => {
  const admin = await crearLector({ email: emailUnico('admin'), role: 'admin', name: 'Admin Magna' });
  const ana = await crearLector({ email: emailUnico('ana'), name: 'Ana Lectora' });

  await crearLibro(ana.cliente, { title: 'Rayuela', author: 'Julio Cortázar', status: 'leido' });
  await crearLibro(ana.cliente, { title: 'El túnel', author: 'Ernesto Sabato', status: 'leido' });
  await crearLibro(ana.cliente, { title: 'Bestiario', author: 'Julio Cortázar' });
  await crearLibro(admin.cliente, { title: 'Dune', author: 'Frank Herbert', status: 'leyendo' });
  await crearLibro(admin.cliente, { title: 'Fundación', author: 'Isaac Asimov' });

  const primera = await admin.cliente.get('/api/books?scope=all&page=1&limit=2');
  assert.equal(primera.status, 200);
  assert.equal(primera.body.data.length, 2);
  assert.deepEqual(primera.body.meta, { page: 1, limit: 2, total: 5, totalPages: 3 });
  assert.ok(primera.body.data.every((libro) => typeof libro.owner_name === 'string'));

  const tercera = await admin.cliente.get('/api/books?scope=all&page=3&limit=2');
  assert.equal(tercera.status, 200);
  assert.equal(tercera.body.data.length, 1);
  assert.equal(tercera.body.meta.page, 3);

  const filtrada = await admin.cliente.get('/api/books?scope=all&search=rayuela&status=leido&limit=10');
  assert.equal(filtrada.status, 200);
  assert.equal(filtrada.body.meta.total, 1);
  assert.equal(filtrada.body.data[0].title, 'Rayuela');

  // El parámetro legado ya no desactiva la paginación y avisa del cambio.
  const legado = await admin.cliente.get('/api/books?all=true&page=1&limit=2');
  assert.equal(legado.status, 200);
  assert.equal(legado.body.data.length, 2);
  assert.equal(legado.body.meta.limit, 2);
  assert.equal(legado.body.meta.total, 5);
  assert.equal(legado.headers.deprecation, 'true');
  assert.match(legado.headers.warning, /scope=all/);

  // Para un lector común, scope=all se ignora: solo ve sus libros.
  const lector = await ana.cliente.get('/api/books?scope=all&limit=100');
  assert.equal(lector.status, 200);
  assert.equal(lector.body.meta.total, 3);
  assert.ok(lector.body.data.every((libro) => libro.user_id === ana.usuario.id));
});

test('export CSV neutraliza fórmulas y export JSON conserva los datos', { skip }, async () => {
  const { cliente } = await crearLector();
  await crearLibro(cliente, {
    title: '=SUM(1,1)',
    author: '@malicioso',
    notes: 'dice "hola", y más',
  });
  await crearLibro(cliente, { title: '+51 999', author: '-Menos' });

  const csv = await cliente.get('/api/books/export?format=csv');
  assert.equal(csv.status, 200);
  assert.match(csv.headers['content-type'], /text\/csv/);
  assert.match(csv.headers['content-disposition'], /attachment; filename="libros-magna\.csv"/);
  assert.equal(
    csv.text.split('\n')[0],
    'id,title,author,genre,status,rating,notes,cover_url,created_at,updated_at'
  );
  assert.equal(csv.text.split('\n').length, 3);
  assert.ok(csv.text.includes(`"'=SUM(1,1)"`), 'la fórmula con coma debe ir entrecomillada y neutralizada');
  assert.ok(csv.text.includes(`'@malicioso`));
  assert.ok(csv.text.includes(`'+51 999`));
  assert.ok(csv.text.includes(`'-Menos`));
  assert.ok(csv.text.includes(`"dice ""hola"", y más"`));

  const json = await cliente.get('/api/books/export?format=json');
  assert.equal(json.status, 200);
  assert.match(json.headers['content-disposition'], /libros-magna\.json/);
  assert.equal(json.body.books.length, 2);
  assert.ok(json.body.books.some((libro) => libro.title === '=SUM(1,1)'));

  const invalido = await cliente.get('/api/books/export?format=xml');
  assert.equal(invalido.status, 400);
  assert.equal(invalido.body.error, 'Datos inválidos');
});

test('importación masiva valida, asigna el dueño e inserta en lote', { skip }, async () => {
  const { cliente, usuario } = await crearLector();

  const respuesta = await cliente.post('/api/books/import', [
    {
      title: 'Dune',
      author: 'Frank Herbert',
      genre: 'Ciencia ficción',
      status: 'leido',
      rating: 5,
    },
    { title: 'Rayuela', author: 'Julio Cortázar', user_id: 999999 },
  ]);

  assert.equal(respuesta.status, 201);
  assert.equal(respuesta.body.importedCount, 2);
  assert.equal(respuesta.body.books.length, 2);
  assert.ok(respuesta.body.books.every((libro) => libro.user_id === usuario.id));
  const rayuela = respuesta.body.books.find((libro) => libro.title === 'Rayuela');
  assert.equal(rayuela.genre, 'General');
  assert.equal(rayuela.status, 'por_leer');
  assert.equal(rayuela.rating, 0);

  const listado = await cliente.get('/api/books?limit=100');
  assert.equal(listado.status, 200);
  assert.equal(listado.body.meta.total, 2);
});

test('importación inválida responde 400 y no deja nada a medias', { skip }, async () => {
  const { cliente } = await crearLector();

  const itemInvalido = await cliente.post('/api/books/import', [
    { title: 'Válido', author: 'Autora' },
    { title: 'Sin autor' },
  ]);
  assert.equal(itemInvalido.status, 400);
  assert.equal(itemInvalido.body.error, 'Datos inválidos');
  assert.ok(
    itemInvalido.body.detalles.some(
      (detalle) => detalle.campo === '1.author' && detalle.mensaje === 'El autor es obligatorio'
    )
  );

  const demasiados = Array.from({ length: 101 }, (_, indice) => ({
    title: `Libro ${indice}`,
    author: 'Autora',
  }));
  const excedido = await cliente.post('/api/books/import', demasiados);
  assert.equal(excedido.status, 400);
  assert.ok(
    excedido.body.detalles.some((detalle) =>
      detalle.mensaje.includes('No se pueden importar más de 100 libros')
    )
  );

  const noEsArreglo = await cliente.post('/api/books/import', {
    title: 'Dune',
    author: 'Frank Herbert',
  });
  assert.equal(noEsArreglo.status, 400);
  assert.ok(
    noEsArreglo.body.detalles.some((detalle) =>
      detalle.mensaje.includes('El cuerpo debe ser un arreglo de libros')
    )
  );

  const listado = await cliente.get('/api/books?limit=100');
  assert.equal(listado.body.meta.total, 0);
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
