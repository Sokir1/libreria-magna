// ============================================================
// test/unit/bookService.test.js
// Pruebas del servicio de libros contra test/helpers/fakePool.js.
// No se abre ninguna conexión real: cada consulta queda registrada.
// ============================================================
'use strict';

// config/env.js exige SESSION_SECRET al importarse (vía config/db.js).
process.env.SESSION_SECRET = 'secreto-de-pruebas-unitarias-con-mas-de-32-caracteres';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { crearFakePool } = require('../helpers/fakePool');
const db = require('../../config/db');
const bookService = require('../../services/bookService');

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
test('getBooks usa SQL parametrizado y respeta page, limit, sort y order', async () => {
  pool.setNextResult([{ total: 12 }]);
  pool.setNextResult([{ id: 1, title: 'Dune' }]);

  const resultado = await bookService.getBooks({
    userId: 7,
    page: 2,
    limit: 5,
    sort: 'title',
    order: 'asc',
  });

  assert.equal(pool.llamadas.length, 2);
  const [consultaTotal, consultaFilas] = pool.llamadas;

  assert.match(consultaTotal.sql, /SELECT COUNT\(\*\)::int AS total FROM books b/);
  assert.match(consultaTotal.sql, /WHERE b\.user_id = \$1/);
  assert.deepEqual(consultaTotal.params, [7]);

  assert.match(consultaFilas.sql, /JOIN users u ON u\.id = b\.user_id/);
  assert.match(consultaFilas.sql, /ORDER BY b\.title ASC, b\.id ASC/);
  assert.match(consultaFilas.sql, /LIMIT \$2 OFFSET \$3/);
  assert.deepEqual(consultaFilas.params, [7, 5, 5]);

  assert.deepEqual(resultado, {
    rows: [
      {
        id: 1,
        title: 'Dune',
        started_at: null,
        finished_at: null,
        progress_percent: null,
      },
    ],
    total: 12,
    page: 2,
    limit: 5,
  });
});

test('getBooks aplica paginación y orden por defecto', async () => {
  pool.setNextResult([{ total: 0 }]);
  pool.setNextResult([]);

  const resultado = await bookService.getBooks({ userId: 3 });
  const consultaFilas = pool.llamadas[1];

  assert.match(consultaFilas.sql, /ORDER BY b\.updated_at DESC, b\.id DESC/);
  assert.match(consultaFilas.sql, /LIMIT \$2 OFFSET \$3/);
  assert.deepEqual(consultaFilas.params, [3, 20, 0]);
  assert.deepEqual(resultado, { rows: [], total: 0, page: 1, limit: 20 });
});

test('getBooks no interpola sort ni order: usa la lista blanca', async () => {
  pool.setNextResult([{ total: 0 }]);
  pool.setNextResult([]);

  await bookService.getBooks({
    userId: 1,
    sort: 'title; DROP TABLE books; --',
    order: 'asc; DROP TABLE users; --',
  });

  const consultaFilas = pool.llamadas[1];
  assert.match(consultaFilas.sql, /ORDER BY b\.updated_at DESC, b\.id DESC/);
  assert.ok(!consultaFilas.sql.includes('DROP TABLE'));
  assert.ok(!consultaFilas.sql.includes('title;'));
});

test('getBooks ignora claves heredadas del prototipo al elegir la columna de orden', async () => {
  for (const sort of ['__proto__', 'constructor', 'toString']) {
    pool.reset();
    pool.setNextResult([{ total: 0 }]);
    pool.setNextResult([]);

    await bookService.getBooks({ userId: 1, sort });

    assert.match(
      pool.llamadas[1].sql,
      /ORDER BY b\.updated_at DESC, b\.id DESC/,
      `sort=${sort} no debería llegar al SQL`
    );
  }
});

test('getBooks filtra por estado y escapa % y _ en la búsqueda', async () => {
  pool.setNextResult([{ total: 1 }]);
  pool.setNextResult([{ id: 4 }]);

  await bookService.getBooks({ userId: 4, status: 'leido', q: '50%_off' });

  const [consultaTotal, consultaFilas] = pool.llamadas;

  assert.match(
    consultaTotal.sql,
    /b\.user_id = \$1 AND b\.status = \$2 AND \(b\.title ILIKE \$3 ESCAPE '\\' OR b\.author ILIKE \$3 ESCAPE '\\'\)/
  );
  assert.deepEqual(consultaTotal.params, [4, 'leido', '%50\\%\\_off%']);
  assert.deepEqual(consultaFilas.params, [4, 'leido', '%50\\%\\_off%', 20, 0]);
  assert.ok(!consultaFilas.sql.includes('50%_off'), 'el texto buscado no debe concatenarse');
});

test('getBooks sigue paginando aunque limit llegue como null (modo all heredado)', async () => {
  pool.setNextResult([{ total: 2 }]);
  pool.setNextResult([{ id: 1 }, { id: 2 }]);

  const resultado = await bookService.getBooks({ userId: null, limit: null });

  assert.equal(pool.llamadas.length, 2);
  assert.deepEqual(pool.llamadas[0].params, []);
  assert.match(pool.llamadas[1].sql, /LIMIT \$1 OFFSET \$2/);
  assert.deepEqual(pool.llamadas[1].params, [20, 0]);
  assert.deepEqual(resultado, {
    rows: [
      { id: 1, started_at: null, finished_at: null, progress_percent: null },
      { id: 2, started_at: null, finished_at: null, progress_percent: null },
    ],
    total: 2,
    page: 1,
    limit: 20,
  });
});

test('searchBooks reutiliza getBooks con el texto buscado', async () => {
  pool.setNextResult([{ total: 2 }]);
  pool.setNextResult([{ id: 1 }, { id: 2 }]);

  const resultado = await bookService.searchBooks(9, 'magna');

  assert.equal(pool.llamadas.length, 2);
  assert.deepEqual(pool.llamadas[0].params, [9, '%magna%']);
  assert.deepEqual(pool.llamadas[1].params, [9, '%magna%', 20, 0]);
  assert.equal(resultado.total, 2);
  assert.equal(resultado.page, 1);
  assert.equal(resultado.limit, 20);
});

test('la búsqueda escapa la barra invertida para que ILIKE sea literal', async () => {
  pool.setNextResult([{ total: 0 }]);
  pool.setNextResult([]);

  await bookService.searchBooks(9, 'ruta\\secreta');

  assert.equal(pool.llamadas[0].params[1], '%ruta\\\\secreta%');
});

// ------------------------------------------------------------
// Lectura individual
// ------------------------------------------------------------
test('getBookById incluye la comprobación de propiedad en el WHERE', async () => {
  pool.setNextResult([{ id: 3, title: 'Dune' }]);

  const libro = await bookService.getBookById(3, { userId: 8 });

  assert.deepEqual(libro, {
    id: 3,
    title: 'Dune',
    started_at: null,
    finished_at: null,
    progress_percent: null,
  });
  assert.match(pool.llamadas[0].sql, /WHERE b\.id = \$1 AND \(\$2::boolean OR b\.user_id = \$3::integer\)/);
  assert.deepEqual(pool.llamadas[0].params, [3, false, 8]);
});

test('getBookById permite administradores y devuelve null si no hay fila', async () => {
  pool.setNextResult([]);

  const libro = await bookService.getBookById(3, { userId: 8, isAdmin: true });

  assert.equal(libro, null);
  assert.deepEqual(pool.llamadas[0].params, [3, true, 8]);
});

test('getBookById expone cover_url propio y oculta cover_path cuando hay portada subida', async () => {
  pool.setNextResult([
    {
      id: 3,
      title: 'Dune',
      cover_path: '8/3.png',
      cover_url: 'https://heredada.example.com/dune.jpg',
    },
  ]);

  const libro = await bookService.getBookById(3, { userId: 8 });

  assert.equal(libro.cover_url, '/api/books/3/cover');
  assert.equal(Object.prototype.hasOwnProperty.call(libro, 'cover_path'), false);
});

test('getBookById conserva la cover_url heredada cuando no hay portada subida', async () => {
  pool.setNextResult([{ id: 3, title: 'Dune', cover_url: 'https://example.com/dune.jpg' }]);

  const libro = await bookService.getBookById(3, { userId: 8 });

  assert.equal(libro.cover_url, 'https://example.com/dune.jpg');
  assert.equal(Object.prototype.hasOwnProperty.call(libro, 'cover_path'), false);
});

// ------------------------------------------------------------
// Altas y modificaciones
// ------------------------------------------------------------
test('createBook aplica los valores por defecto y parametriza todos los campos', async () => {
  pool.setNextResult([{ id: 1, title: 'Dune' }]);

  const libro = await bookService.createBook({
    title: 'Dune',
    author: 'Frank Herbert',
    userId: 3,
  });

  assert.deepEqual(libro, {
    id: 1,
    title: 'Dune',
    started_at: null,
    finished_at: null,
    progress_percent: null,
  });
  assert.match(
    pool.llamadas[0].sql,
    /INSERT INTO books \(\s*title, author, genre, status, rating, notes, cover_url,\s*pages_total, pages_read, started_at, finished_at, user_id\s*\)/
  );
  assert.match(
    pool.llamadas[0].sql,
    /VALUES \(\$1, \$2, \$3, \$4, \$5, \$6, \$7, \$8, \$9, \$10, \$11, \$12\)/
  );
  assert.deepEqual(pool.llamadas[0].params, [
    'Dune',
    'Frank Herbert',
    'General',
    'por_leer',
    0,
    '',
    '',
    null,
    0,
    null,
    null,
    3,
  ]);
});

test('createBook respeta los valores enviados cuando están presentes', async () => {
  pool.setNextResult([{ id: 2 }]);

  await bookService.createBook({
    title: 'Dune',
    author: 'Frank Herbert',
    genre: 'Ciencia ficción',
    status: 'leido',
    rating: 5,
    notes: 'Excelente',
    cover_url: 'https://example.com/dune.jpg',
    pages_total: 500,
    pages_read: 320,
    started_at: '2026-01-05',
    finished_at: '2026-02-01',
    userId: 3,
  });

  assert.deepEqual(pool.llamadas[0].params, [
    'Dune',
    'Frank Herbert',
    'Ciencia ficción',
    'leido',
    5,
    'Excelente',
    'https://example.com/dune.jpg',
    500,
    320,
    '2026-01-05',
    '2026-02-01',
    3,
  ]);
});

test('getBooks calcula el porcentaje de progreso y normaliza las fechas DATE', async () => {
  pool.setNextResult([{ total: 3 }]);
  pool.setNextResult([
    { id: 1, pages_total: 300, pages_read: 100 },
    { id: 2, pages_total: null, pages_read: 0 },
    {
      id: 3,
      pages_total: 200,
      pages_read: 200,
      started_at: new Date(2026, 0, 5),
      finished_at: '2026-02-01',
    },
  ]);

  const { rows } = await bookService.getBooks({ userId: 7 });

  assert.equal(rows[0].progress_percent, 33);
  assert.equal(rows[1].progress_percent, null);
  assert.equal(rows[2].progress_percent, 100);
  assert.equal(rows[0].started_at, null);
  assert.equal(rows[2].started_at, '2026-01-05');
  assert.equal(rows[2].finished_at, '2026-02-01');
});

test('getBookById redondea el porcentaje y acota páginas leídas fuera de rango', async () => {
  pool.setNextResult([
    {
      id: 3,
      pages_total: 3,
      pages_read: 1,
      started_at: '2026-01-05',
      finished_at: null,
    },
  ]);

  const libro = await bookService.getBookById(3, { userId: 8 });

  assert.equal(libro.progress_percent, 33);
  assert.equal(libro.started_at, '2026-01-05');
  assert.equal(libro.finished_at, null);

  pool.reset();
  pool.setNextResult([{ id: 4, pages_total: 100, pages_read: 150 }]);
  const excedido = await bookService.getBookById(4, { userId: 8 });
  assert.equal(excedido.progress_percent, 100);
});

test('createBook devuelve el porcentaje calculado sobre la fila insertada', async () => {
  pool.setNextResult([{ id: 5, pages_total: 400, pages_read: 100 }]);

  const libro = await bookService.createBook({
    title: 'Dune',
    author: 'Frank Herbert',
    userId: 3,
  });

  assert.equal(libro.progress_percent, 25);
});

test('updateBook acepta los campos de progreso y calcula el porcentaje', async () => {
  pool.setNextResult([{ id: 5, pages_total: 400, pages_read: 100 }]);

  const libro = await bookService.updateBook(5, {
    userId: 9,
    datos: { pages_read: 100, started_at: '2026-01-05', finished_at: '2026-02-01' },
  });

  assert.match(
    pool.llamadas[0].sql,
    /SET pages_read = \$1, started_at = \$2, finished_at = \$3, updated_at = CURRENT_TIMESTAMP/
  );
  assert.deepEqual(pool.llamadas[0].params, [100, '2026-01-05', '2026-02-01', 5, false, 9]);
  assert.equal(libro.progress_percent, 25);
});

test('updateBook incluye user_id en el WHERE y devuelve null cuando no hay filas', async () => {
  pool.setNextResult([]);

  const resultado = await bookService.updateBook(5, {
    userId: 9,
    datos: { title: 'Nuevo título', rating: 4 },
  });

  assert.equal(resultado, null);
  assert.equal(pool.llamadas.length, 1);
  assert.match(pool.llamadas[0].sql, /UPDATE books/);
  assert.match(pool.llamadas[0].sql, /SET title = \$1, rating = \$2, updated_at = CURRENT_TIMESTAMP/);
  assert.match(pool.llamadas[0].sql, /WHERE id = \$3/);
  assert.match(pool.llamadas[0].sql, /AND \(\$4::boolean OR user_id = \$5::integer\)/);
  assert.match(pool.llamadas[0].sql, /RETURNING \*/);
  assert.deepEqual(pool.llamadas[0].params, ['Nuevo título', 4, 5, false, 9]);
});

test('updateBook devuelve la fila actualizada y marca isAdmin como booleano', async () => {
  pool.setNextResult([{ id: 5, title: 'Nuevo título' }]);

  const resultado = await bookService.updateBook(5, {
    userId: 9,
    isAdmin: true,
    datos: { title: 'Nuevo título' },
  });

  assert.deepEqual(resultado, {
    id: 5,
    title: 'Nuevo título',
    started_at: null,
    finished_at: null,
    progress_percent: null,
  });
  assert.deepEqual(pool.llamadas[0].params, ['Nuevo título', 5, true, 9]);
});

test('updateBook no consulta si no hay datos y descarta campos ajenos', async () => {
  const sinDatos = await bookService.updateBook(5, { userId: 9, datos: {} });
  assert.equal(sinDatos, null);
  assert.equal(pool.llamadas.length, 0);

  pool.setNextResult([]);
  await bookService.updateBook(5, {
    userId: 9,
    datos: { title: 'Solo el título', user_id: 999, isAdmin: true },
  });

  assert.match(pool.llamadas[0].sql, /SET title = \$1, updated_at = CURRENT_TIMESTAMP/);
  assert.deepEqual(pool.llamadas[0].params, ['Solo el título', 5, false, 9]);
});

test('deleteBook comprueba la propiedad y devuelve null cuando no hay filas', async () => {
  pool.setNextResult([]);

  const resultado = await bookService.deleteBook(5, { userId: 9 });

  assert.equal(resultado, null);
  assert.match(
    pool.llamadas[0].sql,
    /DELETE FROM books\s+WHERE id = \$1 AND \(\$2::boolean OR user_id = \$3::integer\)\s+RETURNING id/
  );
  assert.deepEqual(pool.llamadas[0].params, [5, false, 9]);
});

test('deleteBook devuelve el id eliminado y permite administradores', async () => {
  pool.setNextResult([{ id: 5 }]);

  const resultado = await bookService.deleteBook(5, { userId: 9, isAdmin: true });

  assert.deepEqual(resultado, { id: 5 });
  assert.deepEqual(pool.llamadas[0].params, [5, true, 9]);
});

// ------------------------------------------------------------
// Estadísticas y errores
// ------------------------------------------------------------
test('getStats usa una sola consulta y devuelve el resumen canónico', async () => {
  pool.setNextResult([
    {
      total: 4,
      leidos: 2,
      leyendo: 1,
      por_leer: 1,
      abandonados: 0,
      average_rating: 3.666,
      top_genres: [
        { genre: 'Ficción', count: 2 },
        { genre: 'Historia', count: 1 },
      ],
      recent_completed: [
        { id: 3, title: 'Rayuela', rating: 5 },
        { id: 1, title: 'Dune', rating: 4 },
      ],
    },
  ]);

  const stats = await bookService.getStats(7);

  assert.equal(pool.llamadas.length, 1);
  assert.match(pool.llamadas[0].sql, /COUNT\(\*\) FILTER \(WHERE status = 'leido'\)/);
  assert.match(pool.llamadas[0].sql, /AS top_genres/);
  assert.match(pool.llamadas[0].sql, /AS recent_completed/);
  assert.match(pool.llamadas[0].sql, /WHERE user_id = \$1/);
  assert.deepEqual(pool.llamadas[0].params, [7]);

  const anioActual = new Date().getFullYear();
  assert.deepEqual(stats, {
    totalBooks: 4,
    byStatus: { por_leer: 1, leyendo: 1, leido: 2, abandonado: 0 },
    averageRating: 3.7,
    topGenres: [
      { genre: 'Ficción', count: 2 },
      { genre: 'Historia', count: 1 },
    ],
    recentCompleted: [
      { id: 3, title: 'Rayuela', rating: 5 },
      { id: 1, title: 'Dune', rating: 4 },
    ],
    temporal: {
      currentYear: anioActual,
      previousYear: anioActual - 1,
      completedByYear: [],
      completedByMonth: [],
      pagesRead: { total: 0, thisYear: 0, lastYear: 0, byYear: [] },
      averageRatingByGenre: [],
      yearComparison: {
        currentYear: anioActual,
        previousYear: anioActual - 1,
        completedThisYear: 0,
        completedLastYear: 0,
        delta: 0,
      },
      readingStreakDays: 0,
    },
  });
});

test('getStats agrega terminados, páginas y valoraciones por año y mes', async () => {
  // La racha se calcula contra la fecha real del servidor; las marcas se
  // generan relativas a hoy para que el caso no dependa del calendario.
  const fechaLocal = (fecha) =>
    `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}-${String(fecha.getDate()).padStart(2, '0')}`;
  const hoy = new Date();
  const ayer = new Date(hoy);
  ayer.setDate(ayer.getDate() - 1);
  const hace3Dias = new Date(hoy);
  hace3Dias.setDate(hace3Dias.getDate() - 3);

  pool.setNextResult([
    {
      total: 8,
      leidos: 6,
      leyendo: 1,
      por_leer: 1,
      abandonados: 0,
      average_rating: 4.2,
      current_year: 2026,
      completed_this_year: 3,
      completed_last_year: 1,
      pages_read_total: 1200,
      pages_read_this_year: 700,
      pages_read_last_year: 200,
      completed_by_year: '[{"year":2026,"count":3},{"year":2025,"count":1}]',
      completed_by_month: [
        { month: 2, count: 1 },
        { month: 7, count: 2 },
      ],
      average_rating_by_genre: [
        { genre: 'Ficción', average_rating: '4.666', count: 3 },
        { genre: 'Historia', average_rating: 4, count: 1 },
      ],
      pages_read_by_year: [
        { year: 2026, pages: 700 },
        { year: 2025, pages: 200 },
      ],
      activity_days: JSON.stringify([fechaLocal(hoy), fechaLocal(ayer), fechaLocal(hace3Dias)]),
    },
  ]);

  const stats = await bookService.getStats(7);

  assert.equal(pool.llamadas.length, 1);
  const sql = pool.llamadas[0].sql;
  assert.match(sql, /EXTRACT\(YEAR FROM finished_at\)/);
  assert.match(sql, /EXTRACT\(MONTH FROM finished_at\)/);
  assert.match(sql, /AS completed_by_year/);
  assert.match(sql, /AS completed_by_month/);
  assert.match(sql, /AS pages_read_by_year/);
  assert.match(sql, /AS average_rating_by_genre/);
  assert.match(sql, /AS activity_days/);
  assert.deepEqual(pool.llamadas[0].params, [7]);

  assert.deepEqual(stats.temporal, {
    currentYear: 2026,
    previousYear: 2025,
    completedByYear: [
      { year: 2026, count: 3 },
      { year: 2025, count: 1 },
    ],
    completedByMonth: [
      { month: 2, count: 1 },
      { month: 7, count: 2 },
    ],
    pagesRead: {
      total: 1200,
      thisYear: 700,
      lastYear: 200,
      byYear: [
        { year: 2026, pages: 700 },
        { year: 2025, pages: 200 },
      ],
    },
    averageRatingByGenre: [
      { genre: 'Ficción', averageRating: 4.7, count: 3 },
      { genre: 'Historia', averageRating: 4, count: 1 },
    ],
    yearComparison: {
      currentYear: 2026,
      previousYear: 2025,
      completedThisYear: 3,
      completedLastYear: 1,
      delta: 2,
    },
    readingStreakDays: 2,
  });
});

test('getStats tolera agregados temporales ausentes o inválidos', async () => {
  pool.setNextResult([
    {
      total: 1,
      current_year: 'dos mil',
      completed_this_year: 'x',
      completed_last_year: -2,
      pages_read_total: 'n/a',
      pages_read_this_year: 12.9,
      pages_read_last_year: null,
      completed_by_year: { year: 2026 },
      completed_by_month: [
        { month: 13, count: 1 },
        { month: 3, count: '2' },
      ],
      average_rating_by_genre: [
        { genre: '', average_rating: 5, count: 1 },
        { genre: 'Poesía', average_rating: 'sin datos', count: 2 },
      ],
      pages_read_by_year: [{ year: 0, pages: 5 }],
      activity_days: '[{"fecha":"2026-01-01"},"2026-01-02"]',
    },
  ]);

  const stats = await bookService.getStats(1);

  assert.equal(stats.temporal.currentYear, new Date().getFullYear());
  assert.equal(stats.temporal.yearComparison.completedThisYear, 0);
  assert.equal(stats.temporal.yearComparison.completedLastYear, 0);
  assert.deepEqual(stats.temporal.pagesRead, { total: 0, thisYear: 12, lastYear: 0, byYear: [] });
  assert.deepEqual(stats.temporal.completedByYear, []);
  assert.deepEqual(stats.temporal.completedByMonth, [{ month: 3, count: 2 }]);
  assert.deepEqual(stats.temporal.averageRatingByGenre, [{ genre: 'Poesía', averageRating: 0, count: 2 }]);
});

test('calcularRacha cuenta días consecutivos y tolera la racha de ayer', () => {
  const hoy = new Date(2026, 10, 29); // 29 de noviembre de 2026, hora local.
  assert.equal(bookService.calcularRacha(['2026-11-29', '2026-11-28', '2026-11-27', '2026-11-24'], hoy), 3);
  assert.equal(bookService.calcularRacha(['2026-11-28', '2026-11-27'], hoy), 2);
  assert.equal(bookService.calcularRacha(['2026-11-26', '2026-11-25'], hoy), 0);
  assert.equal(bookService.calcularRacha([], hoy), 0);
  assert.equal(bookService.calcularRacha(['fecha', '2026-11-29'], hoy), 1);
  // Las marcas repetidas no inflan la racha.
  assert.equal(bookService.calcularRacha(['2026-11-29', '2026-11-29', '2026-11-28'], hoy), 2);
});

test('getStats convierte el promedio ausente o nulo en 0', async () => {
  for (const promedio of [null, 0, 'sin datos']) {
    pool.reset();
    pool.setNextResult([
      {
        total: 0,
        leidos: 0,
        leyendo: 0,
        por_leer: 0,
        abandonados: 0,
        average_rating: promedio,
      },
    ]);

    const stats = await bookService.getStats(1);
    assert.equal(stats.averageRating, 0);
    assert.deepEqual(stats.topGenres, []);
    assert.deepEqual(stats.recentCompleted, []);
  }
});

test('getStats acepta json agregado como texto (drivers que no lo parsean)', async () => {
  pool.setNextResult([
    {
      total: 1,
      leidos: 1,
      leyendo: 0,
      por_leer: 0,
      abandonados: 0,
      average_rating: 5,
      top_genres: '[{"genre":"Poesía","count":1}]',
      recent_completed: '[{"id":9,"title":"Poema"}]',
    },
  ]);

  const stats = await bookService.getStats(1);

  assert.deepEqual(stats.topGenres, [{ genre: 'Poesía', count: 1 }]);
  assert.deepEqual(stats.recentCompleted, [{ id: 9, title: 'Poema' }]);
});

// ------------------------------------------------------------
// Exportación CSV
// ------------------------------------------------------------
test('getBooksForExport filtra por dueño, ordena y no pagina', async () => {
  pool.setNextResult([{ id: 2 }, { id: 1 }]);

  const filas = await bookService.getBooksForExport(5);

  assert.deepEqual(filas, [
    { id: 2, started_at: null, finished_at: null, progress_percent: null },
    { id: 1, started_at: null, finished_at: null, progress_percent: null },
  ]);
  assert.equal(pool.llamadas.length, 1);
  assert.match(pool.llamadas[0].sql, /WHERE user_id = \$1/);
  assert.match(pool.llamadas[0].sql, /ORDER BY updated_at DESC, id DESC/);
  assert.match(pool.llamadas[0].sql, /pages_total, pages_read, started_at, finished_at/);
  assert.match(pool.llamadas[0].sql, /cover_path/, 'La exportación debe resolver la portada subida');
  assert.doesNotMatch(pool.llamadas[0].sql, /LIMIT/);
  assert.deepEqual(pool.llamadas[0].params, [5]);
});

test('neutralizarFormula cubre los prefijos de inyección de fórmulas', () => {
  for (const prefijo of ['=', '+', '-', '@', '\t', '\r']) {
    assert.equal(
      bookService.neutralizarFormula(`${prefijo}SUM(A1)`),
      `'${prefijo}SUM(A1)`,
      `no se neutralizó el prefijo ${JSON.stringify(prefijo)}`
    );
  }
  assert.equal(bookService.neutralizarFormula('Rayuela'), 'Rayuela');
  assert.equal(bookService.neutralizarFormula(null), '');
});

test('celdaCSV entrecomilla comas, comillas y saltos de línea', () => {
  assert.equal(bookService.celdaCSV('Rayuela'), 'Rayuela');
  assert.equal(bookService.celdaCSV('Cortázar, Julio'), '"Cortázar, Julio"');
  assert.equal(bookService.celdaCSV('dice "hola"'), '"dice ""hola"""');
  assert.equal(bookService.celdaCSV('línea 1\nlínea 2'), '"línea 1\nlínea 2"');
  assert.equal(bookService.celdaCSV('=2+2'), "'=2+2");
  assert.equal(bookService.celdaCSV('@cmd'), "'@cmd");
});

test('filasACSV genera cabecera estable y escapa las celdas', () => {
  const csv = bookService.filasACSV([
    {
      id: 1,
      title: '=2+2',
      author: 'Cortázar, Julio',
      genre: 'Ficción',
      status: 'leido',
      rating: 5,
      notes: 'dice "hola"',
      cover_url: '',
      created_at: new Date('2026-01-02T03:04:05.000Z'),
      updated_at: new Date('2026-01-03T03:04:05.000Z'),
    },
  ]);

  const lineas = csv.split('\n');
  assert.equal(lineas[0], 'id,title,author,genre,status,rating,notes,cover_url,created_at,updated_at');
  assert.equal(
    lineas[1],
    `1,'=2+2,"Cortázar, Julio",Ficción,leido,5,"dice ""hola""",,2026-01-02T03:04:05.000Z,2026-01-03T03:04:05.000Z`
  );
});

// ------------------------------------------------------------
// Importación transaccional
// ------------------------------------------------------------
test('importBooks usa BEGIN/COMMIT, inserta todo y libera el cliente', async () => {
  const insertados = [];
  pool.setQueryHandler(async (sql, params) => {
    if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
    if (sql.startsWith('INSERT INTO books')) {
      insertados.push(params);
      return { rows: [{ id: insertados.length, title: params[0] }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });

  const resultado = await bookService.importBooks(7, [
    { title: 'Dune', author: 'Frank Herbert', genre: 'Ciencia ficción', status: 'leido', rating: 5 },
    { title: 'Rayuela', author: 'Julio Cortázar' },
  ]);

  assert.equal(pool.llamadas.length, 4);
  assert.equal(pool.llamadas[0].sql, 'BEGIN');
  assert.match(pool.llamadas[1].sql, /^INSERT INTO books/);
  assert.match(pool.llamadas[2].sql, /^INSERT INTO books/);
  assert.equal(pool.llamadas[3].sql, 'COMMIT');
  assert.deepEqual(resultado, {
    importedCount: 2,
    books: [
      {
        id: 1,
        title: 'Dune',
        started_at: null,
        finished_at: null,
        progress_percent: null,
      },
      {
        id: 2,
        title: 'Rayuela',
        started_at: null,
        finished_at: null,
        progress_percent: null,
      },
    ],
  });
  assert.deepEqual(insertados[0], [
    'Dune',
    'Frank Herbert',
    'Ciencia ficción',
    'leido',
    5,
    '',
    '',
    null,
    0,
    null,
    null,
    7,
  ]);
  assert.deepEqual(insertados[1], [
    'Rayuela',
    'Julio Cortázar',
    'General',
    'por_leer',
    0,
    '',
    '',
    null,
    0,
    null,
    null,
    7,
  ]);
  assert.equal(pool.clientes.length, 1);
  assert.equal(pool.clientes[0].liberado, true);
});

test('importBooks hace ROLLBACK y libera el cliente si una fila falla', async () => {
  let insertos = 0;
  pool.setQueryHandler(async (sql) => {
    if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
    if (sql.startsWith('INSERT INTO books')) {
      insertos += 1;
      if (insertos === 2) throw new Error('falló la segunda fila');
      return { rows: [{ id: 1 }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });

  await assert.rejects(
    () =>
      bookService.importBooks(7, [
        { title: 'Dune', author: 'Frank Herbert' },
        { title: 'Rayuela', author: 'Julio Cortázar' },
      ]),
    /falló la segunda fila/
  );

  const sqls = pool.llamadas.map((llamada) => llamada.sql);
  assert.equal(sqls[0], 'BEGIN');
  assert.ok(sqls.includes('ROLLBACK'));
  assert.ok(!sqls.includes('COMMIT'));
  assert.equal(pool.clientes[0].liberado, true);
});

test('los errores del pool se propagan sin silenciarse', async () => {
  pool.setQueryHandler(async () => {
    throw new Error('conexión perdida');
  });

  await assert.rejects(() => bookService.getBooks({ userId: 1 }), /conexión perdida/);
  await assert.rejects(() => bookService.getStats(1), /conexión perdida/);
  await assert.rejects(() => bookService.deleteBook(1, { userId: 1 }), /conexión perdida/);
});
