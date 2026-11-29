// ============================================================
// test/integration/booksLifecycle.test.js
// Ciclo de vida completo de un libro contra PostgreSQL 16 real:
// creación, lectura, transición por_leer → leyendo → leido,
// calificación, borrado, aislamiento entre dueños, paginación,
// búsqueda, filtro por estado, orden estable entre páginas y
// rechazos de validación e integridad.
//
// Complementa a books.test.js sin editarlo: cada test parte de una
// base limpia (beforeEach → limpiar) y comprueba también la verdad
// de PostgreSQL con SQL directo.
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
  consulta,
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

/** Lee la fila directo de PostgreSQL: la verdad de la base. */
async function libroEnBase(id) {
  const { rows } = await consulta(
    `SELECT id, user_id, title, author, genre, status, rating, notes, created_at, updated_at
       FROM books
      WHERE id = $1`,
    [id]
  );
  return rows[0] || null;
}

/**
 * Recorre todas las páginas de un listado y devuelve los ids en el
 * orden recibido junto con las `meta` de cada página.
 */
async function recorrerPaginas(cliente, rutaBase, limite) {
  const ids = [];
  const metas = [];
  let page = 1;
  let totalPages = 1;

  while (page <= totalPages) {
    const separador = rutaBase.includes('?') ? '&' : '?';
    const respuesta = await cliente.get(`${rutaBase}${separador}page=${page}&limit=${limite}`);
    assert.equal(respuesta.status, 200, JSON.stringify(respuesta.body));
    metas.push(respuesta.body.meta);
    totalPages = respuesta.body.meta.totalPages;
    ids.push(...respuesta.body.data.map((libro) => libro.id));
    page += 1;
  }

  return { ids, metas };
}

test(
  'el ciclo crear → leer → leyendo → leido con calificación y borrado persiste en PostgreSQL',
  { skip },
  async () => {
    const { cliente, usuario } = await crearLector({ name: 'Ana Lectora' });

    // 1. Creación: 201 y estado inicial por_leer.
    const creado = await cliente.post('/api/books', {
      title: 'Cien años de soledad',
      author: 'Gabriel García Márquez',
      genre: 'Ficción',
      notes: 'Relectura',
    });
    assert.equal(creado.status, 201);
    assert.equal(creado.body.message, 'Libro agregado');

    const libro = creado.body.book;
    assert.ok(Number.isInteger(libro.id) && libro.id > 0);
    assert.equal(libro.user_id, usuario.id);
    assert.equal(libro.status, 'por_leer');
    assert.equal(libro.rating, 0);

    // PostgreSQL real: la fila existe con los valores enviados.
    const filaCreada = await libroEnBase(libro.id);
    assert.ok(filaCreada, 'el libro debería existir en PostgreSQL');
    assert.equal(filaCreada.user_id, usuario.id);
    assert.equal(filaCreada.title, 'Cien años de soledad');
    assert.equal(filaCreada.author, 'Gabriel García Márquez');
    assert.equal(filaCreada.genre, 'Ficción');
    assert.equal(filaCreada.status, 'por_leer');
    assert.equal(filaCreada.rating, 0);
    assert.ok(filaCreada.updated_at >= filaCreada.created_at);

    // 2. Lectura por id, con el nombre del dueño resuelto por el JOIN.
    const leido = await cliente.get(`/api/books/${libro.id}`);
    assert.equal(leido.status, 200);
    assert.equal(leido.body.book.id, libro.id);
    assert.equal(leido.body.book.title, 'Cien años de soledad');
    assert.equal(leido.body.book.owner_name, 'Ana Lectora');

    // 3. por_leer → leyendo.
    const aLeyendo = await cliente.put(`/api/books/${libro.id}`, { status: 'leyendo' });
    assert.equal(aLeyendo.status, 200);
    assert.equal(aLeyendo.body.message, 'Libro actualizado');
    assert.equal(aLeyendo.body.book.status, 'leyendo');
    assert.equal(aLeyendo.body.book.title, 'Cien años de soledad');
    assert.equal((await libroEnBase(libro.id)).status, 'leyendo');

    // 4. leyendo → leido y calificación en la misma actualización.
    const aLeido = await cliente.put(`/api/books/${libro.id}`, { status: 'leido', rating: 5 });
    assert.equal(aLeido.status, 200);
    assert.equal(aLeido.body.book.status, 'leido');
    assert.equal(aLeido.body.book.rating, 5);

    const filaFinal = await libroEnBase(libro.id);
    assert.equal(filaFinal.status, 'leido');
    assert.equal(filaFinal.rating, 5);

    // El cambio se ve en una petición nueva: listado, filtro y stats.
    const filtrado = await cliente.get('/api/books?status=leido');
    assert.equal(filtrado.status, 200);
    assert.deepEqual(
      filtrado.body.data.map((item) => item.id),
      [libro.id]
    );
    assert.equal(filtrado.body.meta.total, 1);

    const stats = await cliente.get('/api/books/stats');
    assert.equal(stats.status, 200);
    // Contrato canónico de /api/books/stats (docs/API.md y openapi.yaml):
    // totales por estado, promedio redondeado, géneros y últimos terminados.
    assert.equal(stats.body.stats.totalBooks, 1);
    assert.deepEqual(stats.body.stats.byStatus, {
      por_leer: 0,
      leyendo: 0,
      leido: 1,
      abandonado: 0,
    });
    assert.equal(stats.body.stats.averageRating, 5);
    assert.deepEqual(stats.body.stats.topGenres, [{ genre: 'Ficción', count: 1 }]);
    assert.equal(stats.body.stats.recentCompleted.length, 1);
    assert.equal(stats.body.stats.recentCompleted[0].id, libro.id);
    assert.equal(stats.body.stats.recentCompleted[0].status, 'leido');

    // 5. Borrado: 204 sin cuerpo y la fila desaparece de PostgreSQL.
    const borrado = await cliente.delete(`/api/books/${libro.id}`);
    assert.equal(borrado.status, 204);
    assert.equal(borrado.text, '');
    assert.equal(await libroEnBase(libro.id), null);

    const despues = await cliente.get(`/api/books/${libro.id}`);
    assert.equal(despues.status, 404);
    assert.equal(despues.body.error, 'Libro no encontrado');

    const { rows } = await consulta('SELECT COUNT(*)::int AS total FROM books WHERE user_id = $1', [
      usuario.id,
    ]);
    assert.equal(rows[0].total, 0);
  }
);

test('una actualización parcial de la calificación conserva el resto del libro', { skip }, async () => {
  const { cliente } = await crearLector();
  const libro = await crearLibro(cliente, {
    title: 'Rayuela',
    author: 'Julio Cortázar',
    genre: 'Ficción',
    status: 'leyendo',
    rating: 2,
    notes: 'Leer capítulo 7',
  });

  const respuesta = await cliente.put(`/api/books/${libro.id}`, { rating: 4 });

  assert.equal(respuesta.status, 200);
  assert.equal(respuesta.body.book.rating, 4);
  assert.equal(respuesta.body.book.status, 'leyendo');
  assert.equal(respuesta.body.book.title, 'Rayuela');
  assert.equal(respuesta.body.book.author, 'Julio Cortázar');
  assert.equal(respuesta.body.book.genre, 'Ficción');
  assert.equal(respuesta.body.book.notes, 'Leer capítulo 7');

  const fila = await libroEnBase(libro.id);
  assert.equal(fila.rating, 4);
  assert.equal(fila.status, 'leyendo');
  assert.equal(fila.title, 'Rayuela');

  // La calificación también se refleja en el promedio de stats.
  const stats = await cliente.get('/api/books/stats');
  assert.equal(stats.body.stats.averageRating, 4);
});

test('el dueño B recibe 404 al leer, editar o borrar el libro de A y no lo altera', { skip }, async () => {
  const ana = await crearLector({ email: emailUnico('ana'), name: 'Ana' });
  const beto = await crearLector({ email: emailUnico('beto'), name: 'Beto' });

  const libro = await crearLibro(ana.cliente, {
    title: 'Privado de Ana',
    author: 'Autora',
    status: 'leyendo',
    rating: 4,
  });

  const lecturaAjena = await beto.cliente.get(`/api/books/${libro.id}`);
  assert.equal(lecturaAjena.status, 404);
  assert.equal(lecturaAjena.body.error, 'Libro no encontrado');

  const edicionAjena = await beto.cliente.put(`/api/books/${libro.id}`, {
    title: 'Secuestrado',
    status: 'leido',
    rating: 0,
  });
  assert.equal(edicionAjena.status, 404);
  assert.equal(edicionAjena.body.error, 'Libro no encontrado');

  const borradoAjeno = await beto.cliente.delete(`/api/books/${libro.id}`);
  assert.equal(borradoAjeno.status, 404);
  assert.equal(borradoAjeno.body.error, 'Libro no encontrado');

  // PostgreSQL confirma que la fila de Ana sigue intacta.
  const fila = await libroEnBase(libro.id);
  assert.ok(fila, 'el libro de Ana no debería haberse borrado');
  assert.equal(fila.user_id, ana.usuario.id);
  assert.equal(fila.title, 'Privado de Ana');
  assert.equal(fila.status, 'leyendo');
  assert.equal(fila.rating, 4);

  // El listado de Beto no filtra el libro ajeno ni lo cuenta.
  const listaBeto = await beto.cliente.get('/api/books');
  assert.equal(listaBeto.status, 200);
  assert.equal(listaBeto.body.meta.total, 0);
  assert.deepEqual(listaBeto.body.data, []);

  // La dueña sí puede leerlo y borrarlo.
  assert.equal((await ana.cliente.get(`/api/books/${libro.id}`)).status, 200);
  assert.equal((await ana.cliente.delete(`/api/books/${libro.id}`)).status, 204);
});

test(
  'la paginación no repite ni pierde libros y meta.total se mantiene en cada página',
  { skip },
  async () => {
    const { cliente } = await crearLector();
    const creados = [];

    for (let indice = 1; indice <= 7; indice += 1) {
      const numero = String(indice).padStart(2, '0');
      creados.push(
        await crearLibro(cliente, {
          title: `Libro ${numero}`,
          author: `Autor ${numero}`,
        })
      );
    }

    const primera = await cliente.get('/api/books?sort=title&order=asc&page=1&limit=3');
    assert.equal(primera.status, 200);
    assert.equal(primera.body.data.length, 3);
    assert.deepEqual(primera.body.meta, { page: 1, limit: 3, total: 7, totalPages: 3 });

    const segunda = await cliente.get('/api/books?sort=title&order=asc&page=2&limit=3');
    assert.equal(segunda.status, 200);
    assert.equal(segunda.body.data.length, 3);
    assert.deepEqual(segunda.body.meta, { page: 2, limit: 3, total: 7, totalPages: 3 });

    const tercera = await cliente.get('/api/books?sort=title&order=asc&page=3&limit=3');
    assert.equal(tercera.status, 200);
    assert.equal(tercera.body.data.length, 1);
    assert.deepEqual(tercera.body.meta, { page: 3, limit: 3, total: 7, totalPages: 3 });

    const ids = [...primera.body.data, ...segunda.body.data, ...tercera.body.data].map((libro) => libro.id);

    assert.equal(ids.length, 7);
    assert.equal(new Set(ids).size, 7, 'ninguna página debería repetir un libro');
    // Título ascendente coincide con el orden de creación (Libro 01…Libro 07).
    assert.deepEqual(
      ids,
      creados.map((libro) => libro.id)
    );

    // Fuera de rango: lista vacía pero meta.total sigue siendo el total real.
    const fueraDeRango = await cliente.get('/api/books?sort=title&order=asc&page=9&limit=3');
    assert.equal(fueraDeRango.status, 200);
    assert.deepEqual(fueraDeRango.body.data, []);
    assert.deepEqual(fueraDeRango.body.meta, { page: 9, limit: 3, total: 7, totalPages: 3 });

    // Páginas de uno en uno: mismo conjunto, sin pérdidas.
    const deAUno = await recorrerPaginas(cliente, '/api/books?sort=title&order=asc', 1);
    assert.equal(deAUno.ids.length, 7);
    assert.deepEqual(deAUno.ids, ids);
    assert.ok(deAUno.metas.every((meta) => meta.total === 7 && meta.totalPages === 7));

    const { rows } = await consulta('SELECT COUNT(*)::int AS total FROM books');
    assert.equal(rows[0].total, 7);
  }
);

test('el orden por calificación es estable y consistente entre páginas', { skip }, async () => {
  const { cliente } = await crearLector();
  const calificaciones = [5, 3, 3, 4, 0, 2, 5, 1];
  const creados = [];

  for (const [indice, rating] of calificaciones.entries()) {
    creados.push(
      await crearLibro(cliente, {
        title: `Orden ${indice + 1}`,
        author: `Autor ${String.fromCharCode(65 + indice)}`,
        rating,
      })
    );
  }

  const descendente = await recorrerPaginas(cliente, '/api/books?sort=rating&order=desc', 3);
  assert.equal(descendente.ids.length, calificaciones.length);
  assert.equal(new Set(descendente.ids).size, calificaciones.length);
  assert.ok(
    descendente.metas.every((meta) => meta.total === 8),
    'meta.total debe ser el total global en todas las páginas'
  );

  const ratingPorId = new Map(creados.map((libro) => [libro.id, libro.rating]));
  assert.deepEqual(
    descendente.ids.map((id) => ratingPorId.get(id)),
    [5, 5, 4, 3, 3, 2, 1, 0]
  );

  const ascendente = await recorrerPaginas(cliente, '/api/books?sort=rating&order=asc', 3);
  assert.equal(new Set(ascendente.ids).size, calificaciones.length);
  assert.deepEqual(
    ascendente.ids.map((id) => ratingPorId.get(id)),
    [0, 1, 2, 3, 3, 4, 5, 5]
  );

  // El orden por autor también recorre todas las páginas sin repetidos.
  const porAutor = await recorrerPaginas(cliente, '/api/books?sort=author&order=asc', 2);
  assert.equal(new Set(porAutor.ids).size, calificaciones.length);
  assert.ok(porAutor.metas.every((meta) => meta.limit === 2));
});

test(
  'la búsqueda q filtra por título y autor y respeta la paginación junto al filtro status',
  { skip },
  async () => {
    const { cliente } = await crearLector();

    await crearLibro(cliente, {
      title: 'Cien años de soledad',
      author: 'Gabriel García Márquez',
      status: 'leido',
    });
    await crearLibro(cliente, {
      title: 'Rayuela',
      author: 'Julio Cortázar',
      status: 'leyendo',
    });
    await crearLibro(cliente, { title: 'El túnel', author: 'Ernesto Sabato', status: 'leido' });
    await crearLibro(cliente, { title: 'Cien preguntas', author: 'Otro Autor', status: 'por_leer' });

    // Búsqueda por título, sin distinguir mayúsculas.
    const porTitulo = await cliente.get('/api/books?q=CIEN');
    assert.equal(porTitulo.status, 200);
    assert.deepEqual(porTitulo.body.data.map((libro) => libro.title).sort(), [
      'Cien años de soledad',
      'Cien preguntas',
    ]);
    assert.equal(porTitulo.body.meta.total, 2);

    // Búsqueda por autor con acentos y espacios alrededor de q.
    const porAutor = await cliente.get(`/api/books?q=${encodeURIComponent('  Cortázar  ')}`);
    assert.equal(porAutor.status, 200);
    assert.equal(porAutor.body.data.length, 1);
    assert.equal(porAutor.body.data[0].title, 'Rayuela');

    // Filtro por estado paginado de uno en uno.
    const leidos = await recorrerPaginas(cliente, '/api/books?status=leido&sort=title&order=asc', 1);
    assert.equal(leidos.ids.length, 2);
    assert.ok(leidos.metas.every((meta) => meta.total === 2 && meta.totalPages === 2));

    // Búsqueda + estado combinados, con meta consistente.
    const combinado = await cliente.get(`/api/books?q=${encodeURIComponent('cien')}&status=leido`);
    assert.equal(combinado.status, 200);
    assert.equal(combinado.body.data.length, 1);
    assert.equal(combinado.body.data[0].title, 'Cien años de soledad');
    assert.deepEqual(combinado.body.meta, { page: 1, limit: 20, total: 1, totalPages: 1 });

    const sinCoincidencias = await cliente.get(`/api/books?q=${encodeURIComponent('inexistente')}`);
    assert.equal(sinCoincidencias.status, 200);
    assert.deepEqual(sinCoincidencias.body.data, []);
    assert.equal(sinCoincidencias.body.meta.total, 0);
    assert.equal(sinCoincidencias.body.meta.totalPages, 0);
  }
);

test('rechaza calificaciones, estados y títulos inválidos sin escribir en PostgreSQL', { skip }, async () => {
  const { cliente } = await crearLector();

  const casos = [
    { cuerpo: { title: 'Nota 9', author: 'Autor', rating: 9 }, campo: 'rating' },
    { cuerpo: { title: 'Nota -1', author: 'Autor', rating: -1 }, campo: 'rating' },
    { cuerpo: { title: 'Nota decimal', author: 'Autor', rating: 4.5 }, campo: 'rating' },
    { cuerpo: { title: 'Estado raro', author: 'Autor', status: 'terminado' }, campo: 'status' },
    { cuerpo: { title: '   ', author: 'Autor' }, campo: 'title' },
    { cuerpo: { title: 'Sin autor' }, campo: 'author' },
    { cuerpo: { title: 'Género raro', author: 'Autor', genre: 'Terror gótico' }, campo: 'genre' },
  ];

  for (const { cuerpo, campo } of casos) {
    const respuesta = await cliente.post('/api/books', cuerpo);
    assert.equal(respuesta.status, 400, JSON.stringify(cuerpo));
    assert.equal(respuesta.body.error, 'Datos inválidos');
    assert.ok(
      respuesta.body.detalles.some((detalle) => detalle.campo === campo),
      `${campo} debería estar en ${JSON.stringify(respuesta.body.detalles)}`
    );
  }

  // Ninguna de las peticiones rechazadas escribió una fila.
  const { rows } = await consulta('SELECT COUNT(*)::int AS total FROM books');
  assert.equal(rows[0].total, 0);

  // Una actualización inválida tampoco toca la fila existente.
  const libro = await crearLibro(cliente, { title: 'Válido', author: 'Autora', rating: 3 });

  const porRating = await cliente.put(`/api/books/${libro.id}`, { rating: 6 });
  assert.equal(porRating.status, 400);
  assert.ok(porRating.body.detalles.some((detalle) => detalle.campo === 'rating'));

  const porStatus = await cliente.put(`/api/books/${libro.id}`, { status: 'en_curso' });
  assert.equal(porStatus.status, 400);
  assert.ok(porStatus.body.detalles.some((detalle) => detalle.campo === 'status'));

  const vacio = await cliente.put(`/api/books/${libro.id}`, {});
  assert.equal(vacio.status, 400);
  assert.equal(vacio.body.error, 'Datos inválidos');

  const fila = await libroEnBase(libro.id);
  assert.equal(fila.rating, 3);
  assert.equal(fila.status, 'por_leer');
  assert.equal(fila.title, 'Válido');
});

test('rechaza parámetros de listado inválidos con 400 y detalles por campo', { skip }, async () => {
  const { cliente } = await crearLector();
  await crearLibro(cliente, { title: 'Único libro' });

  const casos = [
    { ruta: '/api/books?page=0', campo: 'page' },
    { ruta: '/api/books?page=abc', campo: 'page' },
    { ruta: '/api/books?limit=0', campo: 'limit' },
    { ruta: '/api/books?limit=101', campo: 'limit' },
    { ruta: '/api/books?sort=precio', campo: 'sort' },
    { ruta: '/api/books?order=lado', campo: 'order' },
    { ruta: '/api/books?status=terminado', campo: 'status' },
  ];

  for (const { ruta, campo } of casos) {
    const respuesta = await cliente.get(ruta);
    assert.equal(respuesta.status, 400, ruta);
    assert.equal(respuesta.body.error, 'Datos inválidos');
    assert.ok(
      respuesta.body.detalles.some((detalle) => detalle.campo === campo),
      `${ruta} → ${JSON.stringify(respuesta.body.detalles)}`
    );
  }

  // El listado válido sigue funcionando después de los rechazos.
  const valido = await cliente.get('/api/books?sort=title&order=asc&page=1&limit=1');
  assert.equal(valido.status, 200);
  assert.equal(valido.body.meta.total, 1);
});

test('sin sesión ninguna operación sobre libros responde 2xx', { skip }, async () => {
  const ana = await crearLector();
  const libro = await crearLibro(ana.cliente, { title: 'Solo con sesión', author: 'Autora' });

  const anonimo = crearCliente(app);
  const peticiones = [
    ['get', '/api/books'],
    ['get', '/api/books/stats'],
    ['get', '/api/books/search?q=sesion'],
    ['get', `/api/books/${libro.id}`],
    ['post', '/api/books', { title: 'Intruso', author: 'Nadie' }],
    ['put', `/api/books/${libro.id}`, { title: 'Intruso' }],
    ['delete', `/api/books/${libro.id}`],
  ];

  for (const [metodo, ruta, cuerpo] of peticiones) {
    const respuesta =
      cuerpo === undefined ? await anonimo[metodo](ruta) : await anonimo[metodo](ruta, cuerpo);
    assert.equal(respuesta.status, 401, `${metodo.toUpperCase()} ${ruta}`);
    assert.equal(respuesta.body.error, 'Debes iniciar sesión para acceder');
  }

  // Ninguna petición anónima tocó el libro ni creó filas nuevas.
  const fila = await libroEnBase(libro.id);
  assert.ok(fila);
  assert.equal(fila.title, 'Solo con sesión');
  const { rows } = await consulta('SELECT COUNT(*)::int AS total FROM books');
  assert.equal(rows[0].total, 1);
});

test('PostgreSQL rechaza estados, notas y dueños inválidos aunque se salte la API', { skip }, async () => {
  const { usuario } = await crearLector();

  // books_status_check
  await assert.rejects(
    () =>
      consulta(
        `INSERT INTO books (user_id, title, author, status)
         VALUES ($1, 'Integridad', 'Autor', 'en_curso')`,
        [usuario.id]
      ),
    (error) => error.code === '23514' && error.constraint === 'books_status_check'
  );

  // books_rating_check
  await assert.rejects(
    () =>
      consulta(
        `INSERT INTO books (user_id, title, author, rating)
         VALUES ($1, 'Integridad', 'Autor', 7)`,
        [usuario.id]
      ),
    (error) => error.code === '23514' && error.constraint === 'books_rating_check'
  );

  // books_title_length_check (título solo con espacios)
  await assert.rejects(
    () =>
      consulta(
        `INSERT INTO books (user_id, title, author)
         VALUES ($1, '   ', 'Autor')`,
        [usuario.id]
      ),
    (error) => error.code === '23514' && error.constraint === 'books_title_length_check'
  );

  // La FK impide un dueño inexistente.
  await assert.rejects(
    () =>
      consulta(
        `INSERT INTO books (user_id, title, author)
         VALUES (999999, 'Huérfano', 'Autor')`
      ),
    (error) => error.code === '23503'
  );

  const { rows } = await consulta('SELECT COUNT(*)::int AS total FROM books');
  assert.equal(rows[0].total, 0);

  // Un estado y una calificación válidos sí entran: las restricciones
  // rechazan solo lo que dice el esquema.
  const { rows: validas } = await consulta(
    `INSERT INTO books (user_id, title, author, status, rating)
     VALUES ($1, 'Integridad', 'Autor', 'abandonado', 5)
     RETURNING id, status, rating`,
    [usuario.id]
  );
  assert.equal(validas[0].status, 'abandonado');
  assert.equal(validas[0].rating, 5);
});
