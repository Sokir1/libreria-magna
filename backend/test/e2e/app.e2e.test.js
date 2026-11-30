'use strict';

/* global document, window, localStorage */

// ============================================================
// test/e2e/app.e2e.test.js
// Pruebas E2E de navegador real para Librería Magna.
//
// - Usa `playwright-core` con el Microsoft Edge instalado en la
//   máquina (`channel: 'msedge'`), igual que tools/captura-api.mjs.
//   No descarga navegadores ni levanta servicios externos.
// - Levanta la app Express en proceso sobre 127.0.0.1:0 (puerto
//   efímero) y sustituye PostgreSQL por `pg-mem` mediante la costura
//   `setPoolForTests` de config/db.js.
// - Los tests son de caja negra: navegan las páginas reales, usan el
//   cliente CSRF del frontend y verifican la interfaz y la API.
//
// Ejecución: `npm run test:e2e` (ver docs/E2E.md).
// Este archivo queda fuera de `npm test` a propósito: el CI no tiene
// Edge instalado y las pruebas de navegador no deben romperlo.
// ============================================================

process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.SESSION_SECRET = 'e2e-libreria-magna-secreto-de-pruebas-2026';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const bcrypt = require('bcrypt');
const { newDb, DataType } = require('pg-mem');
const { chromium } = require('playwright-core');

// Las portadas se escriben en un directorio temporal, nunca en el repo.
// config/env.js lee COVERS_DIR al cargarse, así que se define antes de app.js.
const DIRECTORIO_PORTADAS_E2E = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-e2e-portadas-'));
process.env.COVERS_DIR = DIRECTORIO_PORTADAS_E2E;

const app = require('../../app');
const db = require('../../config/db');

// Canal del navegador instalado. Se puede sobreescribir con
// E2E_CHANNEL=chrome (o cualquier canal soportado por Playwright).
const CANAL = (process.env.E2E_CHANNEL || 'msedge').trim();
const MODO_VISIBLE = process.env.E2E_HEADED === '1';
const PASSWORD_E2E = 'ClaveSegura123';
const EMAIL_E2E = 'lectora.e2e@example.com';

// pg-mem no implementa ILIKE ... ESCAPE ni calcula bien los FILTER de
// getStats. El pool de pruebas reescribe esas dos consultas para que la
// app se comporte como con PostgreSQL sin tocar código de producción.
const dbMemoria = newDb();
// pg-mem no implementa to_char; lo emulamos para que los préstamos
// devuelvan due_date como AAAA-MM-DD igual que PostgreSQL.
dbMemoria.public.registerFunction({
  name: 'to_char',
  args: [DataType.date, DataType.text],
  returns: DataType.text,
  implementation: (valor) => (valor instanceof Date ? valor.toISOString().slice(0, 10) : String(valor ?? '')),
});
// pg-mem tampoco trae char_length ni btrim. El esquema real los usa en
// los CHECK de largo de wishlist y préstamos; los emulamos para que el
// fixture del arnés mantenga la paridad con PostgreSQL.
dbMemoria.public.registerFunction({
  name: 'char_length',
  args: [DataType.text],
  returns: DataType.integer,
  implementation: (valor) => String(valor ?? '').length,
});
dbMemoria.public.registerFunction({
  name: 'btrim',
  args: [DataType.text],
  returns: DataType.text,
  implementation: (valor) => String(valor ?? '').trim(),
});
const adaptadorPg = dbMemoria.adapters.createPg();
const poolMemoria = new adaptadorPg.Pool();

const poolE2E = {
  query: consultarConPuente,
  end: () => poolMemoria.end(),
};

let servidor = null;
let baseUrl = '';
let navegador = null;

async function consultarConPuente(sql, params = []) {
  const texto = String(sql);

  if (texto.includes('COUNT(*) FILTER (WHERE status')) {
    return estadisticasDelUsuario(params[0]);
  }

  if (texto.includes('ILIKE')) {
    const traducida = texto.replace(/(\w+\.\w+) ILIKE (\$\d+) ESCAPE '\\'/g, 'LOWER($1) LIKE LOWER($2)');
    return poolMemoria.query(traducida, params);
  }

  return poolMemoria.query(texto, params);
}

/** Calcula las estadísticas que en PostgreSQL resuelve getStats con FILTER. */
async function estadisticasDelUsuario(userId) {
  const { rows } = await poolMemoria.query(
    `SELECT status, rating, genre, pages_read, started_at, finished_at, updated_at
       FROM books
      WHERE user_id = $1`,
    [userId]
  );

  const contar = (estado) => rows.filter((fila) => fila.status === estado).length;
  const calificados = rows.filter((fila) => Number(fila.rating) > 0);
  const promedio =
    calificados.length === 0
      ? 0
      : calificados.reduce((suma, fila) => suma + Number(fila.rating), 0) / calificados.length;

  // El año en curso se calcula igual que EXTRACT(YEAR FROM CURRENT_DATE).
  const anioActual = new Date().getFullYear();
  const anioAnterior = anioActual - 1;
  const terminados = rows.filter((fila) => fila.finished_at !== null && fila.finished_at !== undefined);
  const anioDe = (valor) => Number(fechaComoISO(valor).slice(0, 4)) || 0;
  const terminadosEsteAnio = terminados.filter((fila) => anioDe(fila.finished_at) === anioActual);
  const terminadosAnioAnterior = terminados.filter((fila) => anioDe(fila.finished_at) === anioAnterior);

  const agrupar = (filas, clave, valor) => {
    const mapa = new Map();
    for (const fila of filas) {
      const grupo = clave(fila);
      mapa.set(grupo, (mapa.get(grupo) || 0) + valor(fila));
    }
    return mapa;
  };

  const completadosPorAnio = [
    ...agrupar(
      terminados,
      (fila) => anioDe(fila.finished_at),
      () => 1
    ).entries(),
  ]
    .map(([year, count]) => ({ year, count }))
    .sort((a, b) => b.year - a.year);
  const completadosPorMes = [
    ...agrupar(
      terminadosEsteAnio,
      (fila) => Number(fechaComoISO(fila.finished_at).slice(5, 7)) || 0,
      () => 1
    ).entries(),
  ]
    .map(([month, count]) => ({ month, count }))
    .sort((a, b) => a.month - b.month);

  const paginasPorAnio = [
    ...agrupar(
      terminados,
      (fila) => anioDe(fila.finished_at),
      (fila) => Number(fila.pages_read) || 0
    ).entries(),
  ]
    .map(([year, pages]) => ({ year, pages }))
    .sort((a, b) => b.year - a.year);

  const porGenero = new Map();
  for (const fila of calificados) {
    const genero = fila.genre;
    const actual = porGenero.get(genero) || { suma: 0, count: 0 };
    actual.suma += Number(fila.rating);
    actual.count += 1;
    porGenero.set(genero, actual);
  }
  const averageRatingByGenre = [...porGenero.entries()]
    .map(([genre, datos]) => ({
      genre,
      average_rating: Number((datos.suma / datos.count).toFixed(1)),
      count: datos.count,
    }))
    .sort(
      (a, b) => b.average_rating - a.average_rating || b.count - a.count || a.genre.localeCompare(b.genre)
    );

  const dias = new Set();
  for (const fila of terminados) dias.add(fechaComoISO(fila.finished_at));
  for (const fila of rows) {
    if (Number(fila.pages_read) > 0) dias.add(fechaComoISO(fila.updated_at));
  }
  const activityDays = [...dias].filter(Boolean).sort().reverse();

  const sumarPaginas = (filas) => filas.reduce((suma, fila) => suma + Number(fila.pages_read || 0), 0);

  return {
    rows: [
      {
        total: rows.length,
        leidos: contar('leido'),
        leyendo: contar('leyendo'),
        por_leer: contar('por_leer'),
        abandonados: contar('abandonado'),
        promedio_rating: promedio.toFixed(1),
        current_year: anioActual,
        completed_this_year: terminadosEsteAnio.length,
        completed_last_year: terminadosAnioAnterior.length,
        pages_read_total: sumarPaginas(rows),
        pages_read_this_year: sumarPaginas(terminadosEsteAnio),
        pages_read_last_year: sumarPaginas(terminadosAnioAnterior),
        completed_by_year: completadosPorAnio,
        completed_by_month: completadosPorMes,
        average_rating_by_genre: averageRatingByGenre,
        pages_read_by_year: paginasPorAnio,
        activity_days: activityDays,
      },
    ],
    rowCount: 1,
  };
}

async function crearEsquema() {
  await poolMemoria.query(`
    CREATE TABLE users (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      email VARCHAR(150) NOT NULL UNIQUE,
      password VARCHAR(255) NOT NULL,
      role VARCHAR(20) NOT NULL DEFAULT 'user',
      avatar_url VARCHAR(500) NOT NULL DEFAULT '',
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT users_role_check CHECK (role IN ('user', 'admin', 'visitante')),
      CONSTRAINT users_email_lowercase_check CHECK (email = LOWER(email))
    );

    CREATE TABLE books (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title VARCHAR(300) NOT NULL,
      author VARCHAR(255) NOT NULL,
      genre VARCHAR(100) NOT NULL DEFAULT 'General',
      status VARCHAR(30) NOT NULL DEFAULT 'por_leer',
      rating INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      cover_url VARCHAR(500) NOT NULL DEFAULT '',
      cover_path VARCHAR(255) NOT NULL DEFAULT '',
      pages_total INTEGER,
      pages_read INTEGER NOT NULL DEFAULT 0,
      started_at DATE,
      finished_at DATE,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT books_status_check
        CHECK (status IN ('por_leer', 'leyendo', 'leido', 'abandonado')),
      CONSTRAINT books_rating_check CHECK (rating BETWEEN 0 AND 5),
      CONSTRAINT books_pages_total_check
        CHECK (pages_total IS NULL OR pages_total > 0),
      CONSTRAINT books_pages_read_check CHECK (pages_read >= 0),
      CONSTRAINT books_pages_progress_check
        CHECK (pages_total IS NULL OR pages_read <= pages_total),
      CONSTRAINT books_reading_dates_check
        CHECK (
          finished_at IS NULL
          OR (started_at IS NOT NULL AND finished_at >= started_at)
        )
    );

    CREATE TABLE loans (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      loaned_to VARCHAR(120) NOT NULL,
      loaned_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      due_date DATE NOT NULL,
      returned_at TIMESTAMP,
      notes TEXT NOT NULL DEFAULT '',
      CONSTRAINT loans_loaned_to_length_check
        CHECK (
          char_length(loaned_to) BETWEEN 1 AND 120
          AND char_length(btrim(loaned_to)) > 0
        )
    );

    CREATE TABLE wishlist_items (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title VARCHAR(300) NOT NULL,
      author VARCHAR(255) NOT NULL DEFAULT '',
      genre VARCHAR(100),
      priority INTEGER NOT NULL DEFAULT 3,
      price NUMERIC(10, 2),
      notes TEXT NOT NULL DEFAULT '',
      book_id INTEGER REFERENCES books(id) ON DELETE SET NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      bought_at TIMESTAMP,
      CONSTRAINT wishlist_items_priority_check
        CHECK (priority BETWEEN 1 AND 5),
      CONSTRAINT wishlist_items_price_check
        CHECK (price IS NULL OR price >= 0),
      CONSTRAINT wishlist_items_title_length_check
        CHECK (
          char_length(title) BETWEEN 1 AND 300
          AND char_length(btrim(title)) > 0
        )
    );
  `);
}

async function limpiarBase() {
  await poolMemoria.query('DELETE FROM wishlist_items');
  await poolMemoria.query('DELETE FROM loans');
  await poolMemoria.query('DELETE FROM books');
  await poolMemoria.query('DELETE FROM users');
}

async function crearUsuarioE2E({
  email = EMAIL_E2E,
  name = 'Lectora E2E',
  role = 'user',
  password = PASSWORD_E2E,
} = {}) {
  // Rondas bajas: el hash solo se usa para iniciar sesión en la suite.
  const hash = await bcrypt.hash(password, 4);
  const { rows } = await poolMemoria.query(
    `INSERT INTO users (name, email, password, role)
     VALUES ($1, $2, $3, $4)
     RETURNING id, name, email, role`,
    [name, email.toLowerCase(), hash, role]
  );
  return { ...rows[0], password };
}

async function crearLibroE2E({
  userId,
  title,
  author,
  genre = 'General',
  status = 'por_leer',
  rating = 0,
  notes = '',
  coverUrl = '',
  pagesTotal = null,
  pagesRead = 0,
  startedAt = null,
  finishedAt = null,
}) {
  const { rows } = await poolMemoria.query(
    `INSERT INTO books (
       title, author, genre, status, rating, notes, cover_url,
       pages_total, pages_read, started_at, finished_at, user_id
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING *`,
    [
      title,
      author,
      genre,
      status,
      rating,
      notes,
      coverUrl,
      pagesTotal,
      pagesRead,
      startedAt,
      finishedAt,
      userId,
    ]
  );
  return rows[0];
}

function fechaComoISO(valor) {
  // pg-mem entrega DATE como medianoche UTC; la API ya normaliza el día.
  if (valor instanceof Date) return valor.toISOString().slice(0, 10);
  return String(valor ?? '').slice(0, 10);
}

/** Fecha AAAA-MM-DD en la zona local (la misma que usa el navegador). */
function fechaLocalISO(desplazamientoDias = 0) {
  const fecha = new Date();
  fecha.setDate(fecha.getDate() + desplazamientoDias);
  const anio = fecha.getFullYear();
  const mes = String(fecha.getMonth() + 1).padStart(2, '0');
  const dia = String(fecha.getDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
}

function vigilarPagina(page) {
  const diagnostico = { pageerrors: [], consola500: [], respuestas500: [] };

  page.on('pageerror', (error) => {
    diagnostico.pageerrors.push(error.message || String(error));
  });
  page.on('console', (mensaje) => {
    if (mensaje.type() !== 'error') return;
    const texto = mensaje.text();
    if (/\b500\b|internal server error/i.test(texto)) {
      diagnostico.consola500.push(texto);
    }
  });
  page.on('response', (respuesta) => {
    if (respuesta.status() >= 500) {
      diagnostico.respuestas500.push(`${respuesta.status()} ${respuesta.url()}`);
    }
  });

  return diagnostico;
}

function assertSinErroresDePagina(diagnostico, contexto) {
  assert.deepEqual(
    diagnostico.pageerrors,
    [],
    `pageerror en ${contexto}: ${JSON.stringify(diagnostico.pageerrors)}`
  );
  assert.deepEqual(
    diagnostico.consola500,
    [],
    `errores de consola 500 en ${contexto}: ${JSON.stringify(diagnostico.consola500)}`
  );
  assert.deepEqual(
    diagnostico.respuestas500,
    [],
    `respuestas HTTP 5xx en ${contexto}: ${JSON.stringify(diagnostico.respuestas500)}`
  );
}

async function crearContexto() {
  return navegador.newContext({
    viewport: { width: 1280, height: 900 },
    locale: 'es-CL',
    colorScheme: 'light',
    reducedMotion: 'reduce',
  });
}

async function esperarLibros(page, cantidad) {
  await page.waitForFunction(
    (total) => document.querySelectorAll('#books-container article.libro').length === total,
    cantidad,
    { timeout: 20000 }
  );
}

async function esperarFilasUsuarios(page, cantidad) {
  await page.waitForFunction(
    (total) => document.querySelectorAll('#users-table tr[data-id]').length === total,
    cantidad,
    { timeout: 20000 }
  );
}

async function esperarContadorUsuarios(page, texto) {
  await page.waitForFunction(
    (esperado) => document.getElementById('usuarios-contador')?.textContent === esperado,
    texto,
    { timeout: 20000 }
  );
}

async function iniciarSesion(page, email, password = PASSWORD_E2E) {
  await page.goto(`${baseUrl}/login.html`, { waitUntil: 'load' });
  await page.waitForSelector('#login-form');
  await page.fill('#email', email);
  await page.fill('#password', password);
  await page.click('#btn-login');
  await page.waitForURL('**/dashboard.html', { timeout: 20000 });
  await page.waitForSelector('#navbar .js-tema');
  await page.waitForFunction(
    () => {
      const stats = document.getElementById('stats-container');
      return stats !== null && !stats.hasAttribute('aria-busy');
    },
    undefined,
    { timeout: 20000 }
  );
}

before(
  async () => {
    await crearEsquema();
    db.setPoolForTests(poolE2E);

    servidor = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
      servidor.once('listening', resolve);
      servidor.once('error', reject);
    });
    baseUrl = `http://127.0.0.1:${servidor.address().port}`;

    try {
      navegador = await chromium.launch({ channel: CANAL, headless: !MODO_VISIBLE });
    } catch (error) {
      throw new Error(
        `No se pudo iniciar el navegador con channel "${CANAL}". ` +
          'Esta suite usa Microsoft Edge instalado en la máquina; ' +
          'ver docs/E2E.md para requisitos y alternativas. ' +
          `Detalle: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  },
  { timeout: 120000 }
);

beforeEach(async () => {
  await limpiarBase();
  // Cada test arranca con el directorio de portadas vacío.
  fs.rmSync(DIRECTORIO_PORTADAS_E2E, { recursive: true, force: true });
  fs.mkdirSync(DIRECTORIO_PORTADAS_E2E, { recursive: true });
});

after(async () => {
  if (navegador) await navegador.close().catch(() => {});
  if (servidor) {
    await new Promise((resolve) => servidor.close(resolve));
  }
  await poolE2E.end().catch(() => {});
  db.resetPoolForTests();
  await db.end().catch(() => {});
  fs.rmSync(DIRECTORIO_PORTADAS_E2E, { recursive: true, force: true });
});

test(
  '1. las páginas públicas cargan sin errores y con estructura accesible',
  { timeout: 120000 },
  async (t) => {
    const contexto = await crearContexto();
    t.after(() => contexto.close());
    const page = await contexto.newPage();
    const diagnostico = vigilarPagina(page);

    const paginas = [
      { ruta: '/', titulo: /librería\s+magna/i },
      { ruta: '/login.html', titulo: /iniciar sesión/i },
    ];

    for (const { ruta, titulo } of paginas) {
      await page.goto(`${baseUrl}${ruta}`, { waitUntil: 'load' });
      await page.waitForSelector('#navbar .js-tema', { timeout: 20000 });

      assert.equal(await page.getAttribute('html', 'lang'), 'es', `${ruta}: lang="es"`);
      assert.equal(await page.locator('h1').count(), 1, `${ruta}: un solo <h1>`);
      assert.match(
        ((await page.locator('h1').textContent()) || '').replace(/\s+/g, ' ').trim(),
        titulo,
        `${ruta}: título del <h1>`
      );

      const saltar = page.locator('a.saltar[href="#contenido"]');
      assert.equal(await saltar.count(), 1, `${ruta}: enlace para saltar al contenido`);
      assert.equal(await saltar.isVisible(), true, `${ruta}: el enlace de salto es visible`);
      assert.match(await saltar.innerText(), /Saltar al contenido/i);

      assert.equal(await page.locator('main#contenido').count(), 1, `${ruta}: <main>`);
      assert.equal(await page.locator('footer#footer').count(), 1, `${ruta}: <footer>`);
    }

    assertSinErroresDePagina(diagnostico, 'páginas públicas');
  }
);

test('2. el tema claro/oscuro se alterna y persiste en localStorage', { timeout: 120000 }, async (t) => {
  const contexto = await crearContexto();
  t.after(() => contexto.close());
  const page = await contexto.newPage();

  await page.goto(`${baseUrl}/`, { waitUntil: 'load' });
  await page.waitForSelector('#navbar .js-tema');
  assert.equal(await page.getAttribute('html', 'data-theme'), 'light');
  assert.equal(await page.evaluate(() => localStorage.getItem('tema')), null);

  await page.click('#navbar .js-tema');
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  assert.equal(await page.evaluate(() => localStorage.getItem('tema')), 'dark');
  assert.equal(await page.getAttribute('meta[name="theme-color"]', 'content'), '#120c08');

  const anuncio = page.locator('#anuncio-tema');
  assert.equal(await anuncio.getAttribute('aria-live'), 'polite');
  assert.match(await anuncio.innerText(), /Tema oscuro activado/);

  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#navbar .js-tema');
  assert.equal(await page.getAttribute('html', 'data-theme'), 'dark');
  assert.equal(await page.evaluate(() => localStorage.getItem('tema')), 'dark');

  await page.click('#navbar .js-tema');
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
  assert.equal(await page.evaluate(() => localStorage.getItem('tema')), 'light');

  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#navbar .js-tema');
  assert.equal(await page.getAttribute('html', 'data-theme'), 'light');
  assert.equal(await page.evaluate(() => localStorage.getItem('tema')), 'light');
});

test(
  '3. recorrido completo: login, búsqueda, alta, edición, borrado y logout',
  { timeout: 120000 },
  async (t) => {
    const usuario = await crearUsuarioE2E();
    await crearLibroE2E({
      userId: usuario.id,
      title: 'Meditaciones',
      author: 'Marco Aurelio',
      genre: 'Filosofía',
      status: 'leido',
      rating: 5,
    });
    await crearLibroE2E({
      userId: usuario.id,
      title: 'La Odisea',
      author: 'Homero',
      genre: 'Poesía',
      status: 'por_leer',
    });

    const contexto = await crearContexto();
    t.after(() => contexto.close());
    const page = await contexto.newPage();
    const diagnostico = vigilarPagina(page);

    await iniciarSesion(page, usuario.email, usuario.password);
    assert.equal((await page.locator('#stat-total').innerText()).trim(), '2');
    await page.waitForFunction(
      () => document.querySelectorAll('#recent-books article.libro').length === 2,
      undefined,
      { timeout: 20000 }
    );

    // Catálogo, búsqueda y filtro por estado.
    await page.goto(`${baseUrl}/items.html`, { waitUntil: 'load' });
    await esperarLibros(page, 2);

    await page.fill('#search-input', 'medit');
    await page.waitForFunction(
      () => document.querySelectorAll('#books-container article.libro').length === 1,
      undefined,
      { timeout: 20000 }
    );
    assert.match(await page.locator('#books-container .libro__titulo').innerText(), /Meditaciones/);
    assert.doesNotMatch(await page.locator('#books-container').innerText(), /La Odisea/);
    assert.equal(
      ((await page.locator('#catalogo-contador').textContent()) || '').trim(),
      'Mostrando 1–1 de 1 libro'
    );

    await page.fill('#search-input', '');
    await esperarLibros(page, 2);

    await page.click('[data-filter="leido"]');
    assert.equal(await page.getAttribute('[data-filter="leido"]', 'aria-pressed'), 'true');
    await esperarLibros(page, 1);
    assert.match(await page.locator('#books-container .libro__titulo').innerText(), /Meditaciones/);

    await page.click('[data-filter="todos"]');
    await esperarLibros(page, 2);

    // Alta de un libro desde el formulario real.
    const tituloNuevo = 'El nombre de la rosa';
    const notaNueva = 'Laberinto, biblioteca y herejía.';
    await page.goto(`${baseUrl}/create-item.html`, { waitUntil: 'load' });
    await page.waitForSelector('#book-form');
    await page.fill('#title', tituloNuevo);
    await page.fill('#author', 'Umberto Eco');
    await page.selectOption('#genre', 'Misterio');
    await page.selectOption('#status', 'leyendo');
    await page.selectOption('#rating', '4');
    await page.fill('#notes', notaNueva);
    await page.click('#btn-guardar');
    await page.waitForURL('**/items.html', { timeout: 20000 });
    await esperarLibros(page, 3);
    assert.match(await page.locator('#books-container').innerText(), /El nombre de la rosa/);

    const { rows: creados } = await poolMemoria.query(
      'SELECT id, status, rating, notes FROM books WHERE title = $1',
      [tituloNuevo]
    );
    assert.equal(creados.length, 1);
    const libroId = creados[0].id;
    assert.equal(creados[0].status, 'leyendo');
    assert.equal(creados[0].rating, 4);
    assert.equal(creados[0].notes, notaNueva);

    // Edición de estado y calificación.
    await page.goto(`${baseUrl}/edit-item.html?id=${libroId}`, { waitUntil: 'load' });
    await page.waitForSelector('#form-editar:not([hidden])', { timeout: 20000 });
    assert.equal(await page.inputValue('#title'), tituloNuevo);
    await page.selectOption('#status', 'leido');
    await page.selectOption('#rating', '5');
    await page.click('#btn-guardar');
    await page.waitForURL('**/items.html', { timeout: 20000 });
    await esperarLibros(page, 3);

    const tarjetaEditada = page.locator('article.libro', { hasText: tituloNuevo });
    assert.equal(await tarjetaEditada.count(), 1);
    assert.equal(((await tarjetaEditada.locator('.insignia').textContent()) || '').trim(), 'Leído');
    assert.equal(await tarjetaEditada.locator('.estrellas').getAttribute('aria-label'), '5 de 5 estrellas');

    const { rows: editados } = await poolMemoria.query('SELECT status, rating FROM books WHERE id = $1', [
      libroId,
    ]);
    assert.deepEqual(editados[0], { status: 'leido', rating: 5 });

    // Borrado con el diálogo de confirmación nativo.
    await tarjetaEditada.locator('[data-accion="eliminar"]').click();
    const dialogo = page.locator('dialog.confirmacion[open]');
    await dialogo.waitFor({ timeout: 10000 });
    assert.match(await dialogo.innerText(), /Eliminar libro/);
    assert.match(await dialogo.innerText(), new RegExp(tituloNuevo));
    await dialogo.locator('[data-accion="aceptar"]').click();

    await esperarLibros(page, 2);
    assert.equal(await page.locator('article.libro', { hasText: tituloNuevo }).count(), 0);
    await page
      .locator('.toast__texto', { hasText: 'Libro eliminado del catálogo.' })
      .waitFor({ timeout: 10000 });

    const { rows: eliminados } = await poolMemoria.query('SELECT id FROM books WHERE id = $1', [libroId]);
    assert.equal(eliminados.length, 0);

    // Logout: la sesión del servidor queda invalidada.
    await page.click('#navbar .js-logout');
    const dialogoCierre = page.locator('dialog.confirmacion[open]');
    await dialogoCierre.waitFor({ timeout: 10000 });
    await dialogoCierre.locator('[data-accion="aceptar"]').click();
    await page.waitForURL('**/login.html', { timeout: 20000 });
    await page.waitForSelector('#login-form');

    const estadoSesion = await page.evaluate(async () => {
      const respuesta = await fetch('/api/auth/me', { headers: { Accept: 'application/json' } });
      return respuesta.status;
    });
    assert.equal(estadoSesion, 401);

    assertSinErroresDePagina(diagnostico, 'recorrido completo');
  }
);

test(
  '4. foco por teclado, landmarks y estados ARIA (dialog, aria-live, aria-invalid)',
  { timeout: 120000 },
  async (t) => {
    const contexto = await crearContexto();
    t.after(() => contexto.close());
    const page = await contexto.newPage();

    // Formulario de login: validación accesible y foco en el primer error.
    await page.goto(`${baseUrl}/login.html`, { waitUntil: 'load' });
    await page.waitForSelector('#login-form');
    await page.click('#btn-login');
    await page.waitForSelector('#email[aria-invalid="true"]');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'email');
    assert.equal(await page.getAttribute('#email', 'aria-describedby'), 'email-error');
    assert.equal(await page.getAttribute('#email-error', 'aria-live'), 'polite');
    assert.match(await page.locator('#email-error').innerText(), /Ingresa tu correo/);
    assert.equal(await page.getAttribute('#password', 'aria-invalid'), 'true');
    assert.equal(await page.locator('#login-error').isHidden(), true);

    // Landmarks y enlace de salto operable con teclado.
    await page.goto(`${baseUrl}/`, { waitUntil: 'load' });
    await page.waitForSelector('#navbar .js-tema');
    assert.equal(await page.locator('main#contenido').count(), 1);
    assert.equal(await page.locator('header#navbar').count(), 1);
    assert.equal(await page.locator('footer#footer').count(), 1);
    assert.equal(await page.locator('nav[aria-label="Navegación principal"]').count(), 1);

    await page.keyboard.press('Tab');
    const primerFoco = await page.evaluate(() => ({
      clase: document.activeElement?.className || '',
      texto: document.activeElement?.textContent?.trim() || '',
    }));
    assert.match(primerFoco.clase, /\bsaltar\b/);
    assert.match(primerFoco.texto, /Saltar al contenido/);

    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.location.hash === '#contenido');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'contenido');

    // Región aria-live que anuncia el cambio de tema.
    await page.click('#navbar .js-tema');
    const anuncio = page.locator('#anuncio-tema[aria-live="polite"]');
    await anuncio.waitFor({ timeout: 10000 });
    assert.match(await anuncio.innerText(), /Tema (oscuro|claro) activado/);

    // Diálogo nativo: atributos, foco inicial, trampa de foco y Escape.
    const usuario = await crearUsuarioE2E({ email: 'a11y.e2e@example.com' });
    await crearLibroE2E({
      userId: usuario.id,
      title: 'Libro accesible',
      author: 'Autora E2E',
      status: 'leido',
    });

    await iniciarSesion(page, usuario.email, usuario.password);
    await page.goto(`${baseUrl}/items.html`, { waitUntil: 'load' });
    await esperarLibros(page, 1);

    assert.equal(await page.getAttribute('#catalogo-contador', 'role'), 'status');
    assert.equal(await page.getAttribute('#catalogo-contador', 'aria-live'), 'polite');

    const botonEliminar = page.locator('article.libro [data-accion="eliminar"]');
    await botonEliminar.focus();
    await page.keyboard.press('Enter');

    const dialogo = page.locator('dialog.confirmacion[open]');
    await dialogo.waitFor({ timeout: 10000 });
    assert.equal(await dialogo.getAttribute('aria-modal'), 'true');
    assert.equal(await dialogo.getAttribute('aria-labelledby'), 'confirmacion-titulo');
    assert.equal((await page.locator('#confirmacion-titulo').innerText()).trim(), 'Eliminar libro');

    await page.waitForFunction(() => document.activeElement?.dataset?.accion === 'cancelar');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.accion), 'aceptar');

    await page.keyboard.press('Escape');
    await page.waitForFunction(() => {
      const abierto = document.querySelector('dialog.confirmacion');
      return abierto !== null && !abierto.open;
    });
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.accion), 'eliminar');
  }
);

test(
  '5. el panel de usuarios pagina en el servidor, busca por correo y filtra por rol',
  { timeout: 120000 },
  async (t) => {
    // 10 cuentas en total: la administradora (id 1) y 9 personas (ids 2–10).
    // Con limit=8 la página 1 muestra 8 filas y la página 2 las 2 más antiguas.
    const admin = await crearUsuarioE2E({
      email: 'admin.panel@example.com',
      name: 'Administradora Panel',
      role: 'admin',
    });
    for (let indice = 1; indice <= 9; indice += 1) {
      await crearUsuarioE2E({
        email: `persona${indice}@example.com`,
        name: `Persona ${indice}`,
      });
    }

    const contexto = await crearContexto();
    t.after(() => contexto.close());
    const page = await contexto.newPage();
    const diagnostico = vigilarPagina(page);

    await iniciarSesion(page, admin.email, admin.password);
    await page.goto(`${baseUrl}/admin.html`, { waitUntil: 'load' });
    await page.waitForSelector('#users-table tr[data-id]', { timeout: 20000 });
    await esperarFilasUsuarios(page, 8);
    await esperarContadorUsuarios(page, 'Mostrando 1–8 de 10 usuarios');
    await page.waitForFunction(
      () => document.getElementById('admin-total-users')?.textContent === '10',
      undefined,
      { timeout: 20000 }
    );

    // Los controles nuevos son accesibles y el contador anuncia resultados.
    assert.equal(
      await page.getAttribute('#admin-usuarios-busqueda', 'aria-label'),
      'Buscar usuarios por nombre o correo'
    );
    assert.equal(await page.getAttribute('#admin-usuarios-rol', 'aria-label'), 'Filtrar usuarios por rol');
    assert.equal(await page.getAttribute('#usuarios-contador', 'role'), 'status');
    assert.equal((await page.locator('#usuarios-indicador').textContent()).trim(), 'Página 1 de 2');
    assert.equal(await page.locator('#paginacion-usuarios').isVisible(), true);

    // La meta del endpoint confirma el limit=8 y las dos páginas.
    const paginaDosApi = await page.evaluate(async () => {
      const respuesta = await fetch('/api/users?page=2&limit=8', {
        headers: { Accept: 'application/json' },
      });
      return { status: respuesta.status, cuerpo: await respuesta.json() };
    });
    assert.equal(paginaDosApi.status, 200);
    assert.deepEqual(paginaDosApi.cuerpo.meta, { page: 2, limit: 8, total: 10, totalPages: 2 });
    assert.deepEqual(
      paginaDosApi.cuerpo.data.map((usuario) => usuario.email),
      ['persona1@example.com', 'admin.panel@example.com']
    );

    // Navegación server-side a la página 2.
    await page.click('#usuarios-siguiente');
    await esperarFilasUsuarios(page, 2);
    await esperarContadorUsuarios(page, 'Mostrando 9–10 de 10 usuarios');
    assert.equal((await page.locator('#usuarios-indicador').textContent()).trim(), 'Página 2 de 2');
    assert.deepEqual(await page.locator('#users-table tr[data-id] .tabla__correo').allInnerTexts(), [
      'persona1@example.com',
      'admin.panel@example.com',
    ]);
    assert.match(
      await page.locator('#users-table tr[data-id]', { hasText: 'admin.panel@example.com' }).innerText(),
      /Tu cuenta/
    );

    // Búsqueda por correo: el total y la única fila corresponden.
    await page.fill('#admin-usuarios-busqueda', 'persona7@example.com');
    await esperarFilasUsuarios(page, 1);
    await esperarContadorUsuarios(page, 'Mostrando 1–1 de 1 usuario');
    assert.equal((await page.locator('#usuarios-indicador').textContent()).trim(), 'Página 1 de 1');
    const filaBuscada = page.locator('#users-table tr[data-id]');
    assert.equal((await filaBuscada.locator('.tabla__correo').innerText()).trim(), 'persona7@example.com');
    assert.match(await filaBuscada.innerText(), /Persona 7/);

    await page.fill('#admin-usuarios-busqueda', '');
    await esperarFilasUsuarios(page, 8);
    await esperarContadorUsuarios(page, 'Mostrando 1–8 de 10 usuarios');

    // Filtro por rol: solo la administradora.
    await page.selectOption('#admin-usuarios-rol', 'admin');
    await esperarFilasUsuarios(page, 1);
    await esperarContadorUsuarios(page, 'Mostrando 1–1 de 1 usuario');
    const filaAdmin = page.locator('#users-table tr[data-id]');
    assert.equal((await filaAdmin.locator('.tabla__correo').innerText()).trim(), 'admin.panel@example.com');
    assert.equal((await filaAdmin.locator('.insignia').textContent()).trim(), 'Administrador');

    await page.selectOption('#admin-usuarios-rol', '');
    await esperarFilasUsuarios(page, 8);
    await esperarContadorUsuarios(page, 'Mostrando 1–8 de 10 usuarios');

    // Cambiar rol en la página 2 recarga esa página con el dato del servidor.
    await page.click('#usuarios-siguiente');
    await esperarFilasUsuarios(page, 2);
    const filaPersona1 = page.locator('#users-table tr[data-id]', { hasText: 'persona1@example.com' });
    await filaPersona1.locator('select[data-accion="rol"]').selectOption('visitante');
    const dialogoRol = page.locator('dialog.confirmacion[open]');
    await dialogoRol.waitFor({ timeout: 10000 });
    await dialogoRol.locator('[data-accion="aceptar"]').click();
    await page.waitForFunction(
      () => {
        const filas = [...document.querySelectorAll('#users-table tr[data-id]')];
        const fila = filas.find((elemento) => elemento.textContent.includes('persona1@example.com'));
        return fila?.querySelector('.insignia')?.textContent.trim() === 'Visitante';
      },
      undefined,
      { timeout: 20000 }
    );
    const { rows: rolActualizado } = await poolMemoria.query('SELECT role FROM users WHERE email = $1', [
      'persona1@example.com',
    ]);
    assert.equal(rolActualizado[0].role, 'visitante');

    // Eliminar recarga la página actual y actualiza los totales.
    await page
      .locator('#users-table tr[data-id]', { hasText: 'persona1@example.com' })
      .locator('[data-accion="eliminar"]')
      .click();
    const dialogoBaja = page.locator('dialog.confirmacion[open]');
    await dialogoBaja.waitFor({ timeout: 10000 });
    await dialogoBaja.locator('[data-accion="aceptar"]').click();
    await esperarFilasUsuarios(page, 1);
    await esperarContadorUsuarios(page, 'Mostrando 9–9 de 9 usuarios');
    await page.waitForFunction(
      () => document.getElementById('admin-total-users')?.textContent === '9',
      undefined,
      { timeout: 20000 }
    );
    assert.equal((await page.locator('#usuarios-indicador').textContent()).trim(), 'Página 2 de 2');

    const { rows: restantes } = await poolMemoria.query('SELECT COUNT(*)::int AS total FROM users');
    assert.equal(restantes[0].total, 9);
    const { rows: eliminado } = await poolMemoria.query('SELECT id FROM users WHERE email = $1', [
      'persona1@example.com',
    ]);
    assert.equal(eliminado.length, 0);

    assertSinErroresDePagina(diagnostico, 'panel de usuarios');
  }
);

test(
  '6. el progreso de lectura guarda páginas y fechas, valida y muestra el porcentaje',
  { timeout: 120000 },
  async (t) => {
    const usuario = await crearUsuarioE2E({ email: 'progreso.e2e@example.com' });

    const contexto = await crearContexto();
    t.after(() => contexto.close());
    const page = await contexto.newPage();
    const diagnostico = vigilarPagina(page);

    await iniciarSesion(page, usuario.email, usuario.password);
    await page.goto(`${baseUrl}/create-item.html`, { waitUntil: 'load' });
    await page.waitForSelector('#book-form');

    // Validación del frontend: páginas leídas > totales no llega a la API.
    await page.fill('#title', 'El nombre de la rosa');
    await page.fill('#author', 'Umberto Eco');
    await page.selectOption('#status', 'leyendo');
    await page.fill('#pages_total', '400');
    await page.fill('#pages_read', '500');
    await page.click('#btn-guardar');
    await page.waitForSelector('#pages_read[aria-invalid="true"]', { timeout: 10000 });
    assert.match(
      await page.locator('#pages_read-error').innerText(),
      /no pueden superar las páginas totales/i
    );
    assert.match(page.url(), /create-item\.html/);

    // El resumen vivo usa la misma fórmula entera que el backend.
    await page.fill('#pages_read', '100');
    await page.fill('#started_at', '2026-01-10');
    await page.waitForFunction(
      () => {
        const resumen = document.getElementById('progreso-resumen');
        return resumen !== null && !resumen.hidden && /25 %/.test(resumen.textContent);
      },
      undefined,
      { timeout: 10000 }
    );

    await page.click('#btn-guardar');
    await page.waitForURL('**/items.html', { timeout: 20000 });
    await esperarLibros(page, 1);

    const tarjeta = page.locator('article.libro', { hasText: 'El nombre de la rosa' });
    assert.match(await tarjeta.locator('.libro__progreso-texto').innerText(), /25 % · 100 de 400 páginas/);

    const { rows: creados } = await poolMemoria.query(
      'SELECT id, pages_total, pages_read, started_at, finished_at, status FROM books WHERE title = $1',
      ['El nombre de la rosa']
    );
    assert.equal(creados.length, 1);
    const libroId = creados[0].id;
    assert.equal(creados[0].pages_total, 400);
    assert.equal(creados[0].pages_read, 100);
    assert.equal(fechaComoISO(creados[0].started_at), '2026-01-10');
    assert.equal(creados[0].finished_at, null);
    assert.equal(creados[0].status, 'leyendo');

    // La edición carga páginas y fechas ya guardadas.
    await page.goto(`${baseUrl}/edit-item.html?id=${libroId}`, { waitUntil: 'load' });
    await page.waitForSelector('#form-editar:not([hidden])', { timeout: 20000 });
    assert.equal(await page.inputValue('#pages_total'), '400');
    assert.equal(await page.inputValue('#pages_read'), '100');
    assert.equal(await page.inputValue('#started_at'), '2026-01-10');
    assert.equal(await page.inputValue('#finished_at'), '');
    assert.match(await page.locator('#progreso-resumen').innerText(), /25 %/);

    // Validación alineada de fechas: fin anterior al inicio.
    await page.fill('#started_at', '2026-03-01');
    await page.fill('#finished_at', '2026-02-01');
    await page.click('#btn-guardar');
    await page.waitForSelector('#finished_at[aria-invalid="true"]', { timeout: 10000 });
    assert.match(await page.locator('#finished_at-error').innerText(), /no puede ser anterior/i);
    assert.match(page.url(), /edit-item\.html/);

    // Guardar el final: el estado permanece manual (documentado).
    await page.fill('#started_at', '2026-01-10');
    await page.fill('#pages_read', '400');
    await page.fill('#finished_at', '2026-02-01');
    await page.click('#btn-guardar');
    await page.waitForURL('**/items.html', { timeout: 20000 });
    await esperarLibros(page, 1);

    const tarjetaFinal = page.locator('article.libro', { hasText: 'El nombre de la rosa' });
    assert.match(
      await tarjetaFinal.locator('.libro__progreso-texto').innerText(),
      /100 % · 400 de 400 páginas/
    );
    assert.equal((await tarjetaFinal.locator('.insignia').textContent()).trim(), 'Leyendo');

    const { rows: editados } = await poolMemoria.query(
      'SELECT pages_read, started_at, finished_at, status FROM books WHERE id = $1',
      [libroId]
    );
    assert.equal(editados[0].pages_read, 400);
    assert.equal(fechaComoISO(editados[0].started_at), '2026-01-10');
    assert.equal(fechaComoISO(editados[0].finished_at), '2026-02-01');
    assert.equal(editados[0].status, 'leyendo');

    // El contrato paginado expone el campo calculado sin cambiar el alias.
    const api = await page.evaluate(async () => {
      const respuesta = await fetch('/api/books', { headers: { Accept: 'application/json' } });
      return { status: respuesta.status, cuerpo: await respuesta.json() };
    });
    assert.equal(api.status, 200);
    assert.equal(api.cuerpo.data[0].progress_percent, 100);
    assert.equal(api.cuerpo.books[0].progress_percent, 100);
    assert.equal(api.cuerpo.data[0].started_at, '2026-01-10');
    assert.equal(api.cuerpo.data[0].finished_at, '2026-02-01');

    assertSinErroresDePagina(diagnostico, 'progreso de lectura');
  }
);

test(
  '7. el perfil muestra «Miembro desde», edita los datos y cambia la contraseña con re-login',
  { timeout: 120000 },
  async (t) => {
    const usuario = await crearUsuarioE2E({
      email: 'perfil.e2e@example.com',
      name: 'Lectora Perfil',
    });
    const otra = await crearUsuarioE2E({
      email: 'otra.perfil@example.com',
      name: 'Otra Lectora',
      password: 'OtraClave123',
    });
    const NUEVA_PASSWORD = 'ClaveNueva456';
    const anioActual = new Date().getFullYear();

    // Histórico de dos años: la meta anual debe contar solo el terminado
    // este año aunque byStatus.leido sume los dos.
    await crearLibroE2E({
      userId: usuario.id,
      title: 'Terminado este año',
      author: 'Autora Anual',
      genre: 'Ficción',
      status: 'leido',
      rating: 5,
      pagesTotal: 100,
      pagesRead: 100,
      startedAt: `${anioActual}-01-01`,
      finishedAt: `${anioActual}-02-01`,
    });
    await crearLibroE2E({
      userId: usuario.id,
      title: 'Terminado el año pasado',
      author: 'Autora Previa',
      genre: 'Historia',
      status: 'leido',
      rating: 3,
      pagesTotal: 80,
      pagesRead: 80,
      startedAt: `${anioActual - 1}-04-01`,
      finishedAt: `${anioActual - 1}-05-01`,
    });

    const contexto = await crearContexto();
    t.after(() => contexto.close());
    const page = await contexto.newPage();
    const diagnostico = vigilarPagina(page);

    await iniciarSesion(page, usuario.email, usuario.password);
    await page.goto(`${baseUrl}/profile.html`, { waitUntil: 'load' });
    await page.waitForSelector('#user-name', { timeout: 20000 });
    await page.waitForFunction(
      () => document.getElementById('user-name')?.textContent !== 'Cargando…',
      undefined,
      { timeout: 20000 }
    );

    assert.equal((await page.locator('#user-name').innerText()).trim(), 'Lectora Perfil');
    const desde = page.locator('#user-since');
    await desde.waitFor({ state: 'visible', timeout: 20000 });
    assert.match(await desde.innerText(), /^Miembro desde /);

    // ---------- Estadísticas anuales en el perfil ----------
    await page.waitForFunction(
      () => document.getElementById('profile-terminados-anio')?.textContent === '1',
      undefined,
      { timeout: 20000 }
    );
    assert.match(
      await page.locator('#profile-terminados-etiqueta').innerText(),
      new RegExp(`^Terminados ${anioActual}$`, 'i')
    );
    assert.match(
      await page.locator('#profile-anio-comparacion').innerText(),
      new RegExp(`1 terminado en ${anioActual} · igual que ${anioActual - 1} \\(1\\)`)
    );

    // La meta anual usa los terminados del año en curso, no el histórico.
    await page.fill('#meta-lectura', '10');
    await page.click('#btn-preferencias');
    await page.locator('.toast__texto', { hasText: 'Preferencias guardadas.' }).waitFor({ timeout: 20000 });
    assert.match(
      await page.locator('#meta-progreso-texto').innerText(),
      new RegExp(`1 de 10 libros terminados en ${anioActual} · 10 %`)
    );

    // ---------- Edición de perfil (PUT /api/auth/profile) ----------
    assert.equal(await page.inputValue('#profile-name'), 'Lectora Perfil');
    const avatarUrl = `${baseUrl}/assets/img/favicon.svg`;
    await page.fill('#profile-name', 'Lectora Renovada');
    await page.fill('#profile-avatar', avatarUrl);
    await page.click('#btn-profile');
    await page.locator('.toast__texto', { hasText: 'Perfil actualizado' }).waitFor({ timeout: 20000 });
    assert.equal((await page.locator('#user-name').innerText()).trim(), 'Lectora Renovada');
    await page.waitForSelector('#user-avatar img', { timeout: 20000 });
    assert.equal(await page.getAttribute('#user-avatar img', 'src'), avatarUrl);
    await page.waitForFunction(
      () => document.querySelector('#navbar .usuario__nombre')?.textContent === 'Lectora Renovada',
      undefined,
      { timeout: 20000 }
    );
    const { rows: perfilGuardado } = await poolMemoria.query(
      'SELECT name, avatar_url FROM users WHERE id = $1',
      [usuario.id]
    );
    assert.equal(perfilGuardado[0].name, 'Lectora Renovada');
    assert.equal(perfilGuardado[0].avatar_url, avatarUrl);

    // ---------- Validación de la nueva contraseña en el navegador ----------
    await page.fill('#current-password', usuario.password);
    await page.fill('#new-password', 'corta1');
    await page.fill('#confirm-new-password', 'corta1');
    await page.click('#btn-password');
    await page.waitForSelector('#new-password[aria-invalid="true"]', { timeout: 10000 });
    assert.match(await page.locator('#new-password-error').innerText(), /al menos 8 caracteres/);

    // ---------- Contraseña actual incorrecta: 400 con mensaje ----------
    await page.fill('#new-password', NUEVA_PASSWORD);
    await page.fill('#confirm-new-password', NUEVA_PASSWORD);
    await page.fill('#current-password', 'Incorrecta123');
    await page.click('#btn-password');
    const alertaPassword = page.locator('#password-form-error');
    await alertaPassword.waitFor({ state: 'visible', timeout: 20000 });
    assert.match(await alertaPassword.innerText(), /contraseña actual no es correcta/i);
    assert.equal(await page.getAttribute('#current-password', 'aria-invalid'), 'true');

    // ---------- Cambio correcto ----------
    await page.fill('#current-password', usuario.password);
    await page.click('#btn-password');
    await page.locator('.toast__texto', { hasText: 'Contraseña actualizada' }).waitFor({ timeout: 20000 });
    assert.equal(await page.inputValue('#current-password'), '');
    assert.equal(await page.inputValue('#new-password'), '');

    // La contraseña de otra cuenta no se tocó.
    const { rows: otraFila } = await poolMemoria.query('SELECT password FROM users WHERE id = $1', [otra.id]);
    assert.equal(await bcrypt.compare('OtraClave123', otraFila[0].password), true);

    // ---------- Logout y re-login con la contraseña nueva ----------
    await page.click('#navbar .js-logout');
    const dialogoCierre = page.locator('dialog.confirmacion[open]');
    await dialogoCierre.waitFor({ timeout: 10000 });
    await dialogoCierre.locator('[data-accion="aceptar"]').click();
    await page.waitForURL('**/login.html', { timeout: 20000 });
    await page.waitForSelector('#login-form');

    await page.fill('#email', usuario.email);
    await page.fill('#password', usuario.password);
    await page.click('#btn-login');
    const errorLogin = page.locator('#login-error');
    await errorLogin.waitFor({ state: 'visible', timeout: 20000 });
    assert.match(await errorLogin.innerText(), /Correo o contraseña incorrectos/);

    await page.fill('#password', NUEVA_PASSWORD);
    await page.click('#btn-login');
    await page.waitForURL('**/dashboard.html', { timeout: 20000 });

    const sesion = await page.evaluate(async () => {
      const respuesta = await fetch('/api/auth/me', { headers: { Accept: 'application/json' } });
      return { status: respuesta.status, cuerpo: await respuesta.json() };
    });
    assert.equal(sesion.status, 200);
    assert.match(String(sesion.cuerpo.user.created_at), /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(sesion.cuerpo.user.name, 'Lectora Renovada');
    assert.equal(sesion.cuerpo.user.avatar_url, avatarUrl);

    const { rows: hashNuevo } = await poolMemoria.query('SELECT password FROM users WHERE id = $1', [
      usuario.id,
    ]);
    assert.equal(await bcrypt.compare(NUEVA_PASSWORD, hashNuevo[0].password), true);
    assert.equal(await bcrypt.compare(usuario.password, hashNuevo[0].password), false);

    assertSinErroresDePagina(diagnostico, 'perfil y cambio de contraseña');
  }
);

test(
  '8. el dashboard compara los terminados de este año con el anterior y muestra páginas y género',
  { timeout: 120000 },
  async (t) => {
    const usuario = await crearUsuarioE2E({ email: 'anual.e2e@example.com', name: 'Lectora Anual' });
    const anioActual = new Date().getFullYear();
    const anioAnterior = anioActual - 1;

    // Dos libros terminados en el año en curso, uno el año pasado y uno en
    // curso todavía sin fecha de fin: la comparación debe ignorar este último.
    await crearLibroE2E({
      userId: usuario.id,
      title: 'Ficción de este año',
      author: 'Autora Actual',
      genre: 'Ficción',
      status: 'leido',
      rating: 5,
      pagesTotal: 300,
      pagesRead: 300,
      startedAt: `${anioActual}-01-05`,
      finishedAt: `${anioActual}-03-15`,
    });
    await crearLibroE2E({
      userId: usuario.id,
      title: 'Otra ficción de este año',
      author: 'Autor Actual',
      genre: 'Ficción',
      status: 'leido',
      rating: 4,
      pagesTotal: 200,
      pagesRead: 200,
      startedAt: `${anioActual}-06-01`,
      finishedAt: `${anioActual}-07-10`,
    });
    await crearLibroE2E({
      userId: usuario.id,
      title: 'Historia del año anterior',
      author: 'Autora Previa',
      genre: 'Historia',
      status: 'leido',
      rating: 3,
      pagesTotal: 150,
      pagesRead: 150,
      startedAt: `${anioAnterior}-09-01`,
      finishedAt: `${anioAnterior}-11-20`,
    });
    await crearLibroE2E({
      userId: usuario.id,
      title: 'Lectura en curso',
      author: 'Autor En Curso',
      genre: 'Poesía',
      status: 'leyendo',
      rating: 0,
      pagesTotal: 100,
      pagesRead: 50,
      startedAt: `${anioActual}-08-01`,
    });

    const contexto = await crearContexto();
    t.after(() => contexto.close());
    const page = await contexto.newPage();
    const diagnostico = vigilarPagina(page);

    await iniciarSesion(page, usuario.email, usuario.password);
    await page.waitForSelector('#temporal-section:not([hidden])', { timeout: 20000 });
    await page.waitForFunction(
      (esperado) => document.getElementById('stats-year-current')?.textContent === esperado,
      String(2),
      { timeout: 20000 }
    );

    // Comparación interanual y etiquetas con el año real.
    assert.equal((await page.locator('#stats-year-current').innerText()).trim(), '2');
    assert.equal((await page.locator('#stats-year-previous').innerText()).trim(), '1');
    assert.equal((await page.locator('#stats-year-current-label').innerText()).trim(), String(anioActual));
    assert.equal((await page.locator('#stats-year-previous-label').innerText()).trim(), String(anioAnterior));
    assert.match(await page.locator('#stats-year-delta').innerText(), /\+1 respecto al año anterior/);

    // Páginas totales y reparto por año.
    assert.equal((await page.locator('#stats-pages-total').innerText()).trim(), '700');
    assert.match(
      await page.locator('#stats-pages-year').innerText(),
      new RegExp(`500 páginas leídas en ${anioActual} \\(150 en ${anioAnterior}\\)`)
    );
    assert.match(await page.locator('#stats-years').innerText(), new RegExp(String(anioActual)));
    assert.match(await page.locator('#stats-years').innerText(), /2 libros/);
    assert.match(await page.locator('#stats-pages-years').innerText(), /500 páginas/);

    // Mejor género por promedio de valoración y distribución mensual.
    assert.equal((await page.locator('#stats-best-genre').innerText()).trim(), 'Ficción');
    assert.match(await page.locator('#stats-best-genre-rating').innerText(), /4,5 de 5 · 2 libros/);
    const meses = await page.locator('#stats-months').innerText();
    assert.match(meses, /MAR/i);
    assert.match(meses, /JUL/i);
    assert.match(await page.locator('#stats-streak').innerText(), /Racha actual|Sin racha activa/);

    assertSinErroresDePagina(diagnostico, 'estadísticas anuales');
  }
);

test(
  '9. la lista de deseos crea, edita, marca comprado y elimina con accesibilidad',
  { timeout: 120000 },
  async (t) => {
    const usuario = await crearUsuarioE2E({
      email: 'deseos.e2e@example.com',
      name: 'Lectora Deseos',
    });
    const titulo = 'La mano izquierda de la oscuridad';
    const nota = 'Edición de bolsillo para la feria del libro.';

    const contexto = await crearContexto();
    t.after(() => contexto.close());
    const page = await contexto.newPage();
    const diagnostico = vigilarPagina(page);

    await iniciarSesion(page, usuario.email, usuario.password);
    await page.goto(`${baseUrl}/wishlist.html`, { waitUntil: 'load' });
    await page.waitForSelector('#wishlist-form');

    // ---------- Estructura accesible del panel ----------
    assert.equal(await page.getAttribute('html', 'lang'), 'es');
    assert.equal(await page.locator('h1').count(), 1);
    assert.match(await page.locator('h1').innerText(), /Lista de deseos/i);
    assert.equal(await page.locator('main#contenido').count(), 1);
    assert.equal(await page.locator('footer#footer').count(), 1);
    assert.equal(await page.locator('a.saltar[href="#contenido"]').count(), 1);

    assert.equal(await page.locator('label[for="wishlist-titulo"]').count(), 1);
    assert.notEqual(await page.locator('#wishlist-titulo').getAttribute('required'), null);
    assert.equal(await page.getAttribute('#wishlist-titulo', 'aria-describedby'), 'wishlist-titulo-error');
    assert.equal(await page.getAttribute('#wishlist-titulo-error', 'aria-live'), 'polite');
    assert.equal(await page.getAttribute('#wishlist-error', 'role'), 'alert');

    const filtros = page.locator('[role="group"][aria-label="Filtrar la lista de deseos"]');
    assert.equal(await filtros.count(), 1);
    assert.equal(await filtros.locator('button[data-bought]').count(), 3);
    assert.equal(await page.getAttribute('[data-bought="false"]', 'aria-pressed'), 'true');
    assert.equal(await page.getAttribute('#wishlist-contador', 'role'), 'status');
    assert.equal(await page.getAttribute('#wishlist-contador', 'aria-live'), 'polite');
    assert.equal(await page.getAttribute('#wishlist-lista', 'aria-label'), 'Ítems de la lista de deseos');

    // La lista arranca vacía en el filtro de pendientes.
    await page.waitForFunction(
      () => document.getElementById('wishlist-contador')?.textContent === '0 ítems pendientes',
      undefined,
      { timeout: 20000 }
    );
    await page.waitForFunction(
      () => {
        const lista = document.getElementById('wishlist-lista');
        return lista !== null && !lista.hasAttribute('aria-busy');
      },
      undefined,
      { timeout: 20000 }
    );
    assert.match(await page.locator('#wishlist-lista').innerText(), /No tenés pendientes/);

    // ---------- Validación accesible del título obligatorio ----------
    await page.click('#wishlist-guardar');
    await page.waitForSelector('#wishlist-titulo[aria-invalid="true"]', { timeout: 10000 });
    assert.match(await page.locator('#wishlist-titulo-error').innerText(), /El título es obligatorio/);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'wishlist-titulo');

    // ---------- Alta desde el formulario real ----------
    await page.fill('#wishlist-titulo', titulo);
    await page.fill('#wishlist-autor', 'Ursula K. Le Guin');
    await page.selectOption('#wishlist-genero', 'Ciencia ficción');
    await page.selectOption('#wishlist-prioridad', '1');
    await page.fill('#wishlist-precio', '18990');
    await page.fill('#wishlist-notas', nota);
    await page.click('#wishlist-guardar');

    await page
      .locator('.toast__texto', { hasText: 'Ítem agregado a la lista de deseos' })
      .waitFor({ timeout: 20000 });
    await page.waitForFunction(
      () => document.querySelectorAll('#wishlist-lista article.deseo').length === 1,
      undefined,
      { timeout: 20000 }
    );
    await page.waitForFunction(
      () => document.getElementById('wishlist-contador')?.textContent === '1 ítem pendientes',
      undefined,
      { timeout: 20000 }
    );

    let deseado = page.locator('#wishlist-lista article.deseo').first();
    assert.equal((await deseado.locator('.deseo__titulo').innerText()).trim(), titulo);
    assert.equal((await deseado.locator('.deseo__prioridad').innerText()).trim(), 'P1');
    assert.match(await deseado.locator('.deseo__meta').innerText(), /Ursula K\. Le Guin/);
    assert.match(await deseado.locator('.deseo__meta').innerText(), /Ciencia ficción/);
    assert.match(await deseado.locator('.deseo__meta').innerText(), /18\.990/);
    assert.match(await deseado.locator('.deseo__notas').innerText(), new RegExp(nota));
    assert.equal((await deseado.locator('.deseo__estado').textContent()).trim(), 'Pendiente de compra');
    assert.equal(await deseado.locator('[data-accion="editar"]').count(), 1);
    assert.equal(await deseado.locator('[data-accion="comprar"]').count(), 1);
    assert.equal(await deseado.locator('[data-accion="eliminar"]').count(), 1);
    assert.equal(await page.inputValue('#wishlist-titulo'), '');
    assert.equal((await page.locator('#wishlist-guardar').textContent()).trim(), 'Agregar a la lista');

    const { rows: creados } = await poolMemoria.query('SELECT * FROM wishlist_items WHERE user_id = $1', [
      usuario.id,
    ]);
    assert.equal(creados.length, 1);
    const deseadoId = creados[0].id;
    assert.equal(creados[0].title, titulo);
    assert.equal(creados[0].author, 'Ursula K. Le Guin');
    assert.equal(creados[0].genre, 'Ciencia ficción');
    assert.equal(creados[0].priority, 1);
    assert.equal(Number(creados[0].price), 18990);
    assert.equal(creados[0].notes, nota);
    assert.equal(creados[0].bought_at, null);

    // ---------- Edición desde la tarjeta ----------
    await deseado.locator('[data-accion="editar"]').click();
    assert.equal(await page.inputValue('#wishlist-titulo'), titulo);
    assert.equal(await page.inputValue('#wishlist-prioridad'), '1');
    assert.equal((await page.locator('#wishlist-guardar').textContent()).trim(), 'Guardar cambios');
    assert.equal(await page.locator('#wishlist-cancelar').isVisible(), true);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'wishlist-titulo');

    const tituloEditado = 'La mano izquierda de la oscuridad (edición anotada)';
    await page.fill('#wishlist-titulo', tituloEditado);
    await page.selectOption('#wishlist-prioridad', '2');
    await page.fill('#wishlist-precio', '21000');
    await page.fill('#wishlist-notas', 'Comprar la edición anotada.');
    await page.click('#wishlist-guardar');

    await page.locator('.toast__texto', { hasText: 'Ítem actualizado' }).waitFor({ timeout: 20000 });
    await page.waitForFunction(
      (esperado) =>
        document.querySelector('#wishlist-lista article.deseo .deseo__titulo')?.textContent.trim() ===
        esperado,
      tituloEditado,
      { timeout: 20000 }
    );
    deseado = page.locator('#wishlist-lista article.deseo').first();
    assert.equal((await deseado.locator('.deseo__prioridad').innerText()).trim(), 'P2');
    assert.match(await deseado.locator('.deseo__meta').innerText(), /21\.000/);
    assert.equal((await page.locator('#wishlist-guardar').textContent()).trim(), 'Agregar a la lista');
    assert.equal(await page.locator('#wishlist-cancelar').isHidden(), true);

    const { rows: editados } = await poolMemoria.query(
      'SELECT title, priority, price, notes FROM wishlist_items WHERE id = $1',
      [deseadoId]
    );
    assert.equal(editados[0].title, tituloEditado);
    assert.equal(editados[0].priority, 2);
    assert.equal(Number(editados[0].price), 21000);
    assert.equal(editados[0].notes, 'Comprar la edición anotada.');

    // ---------- Marcar comprado y verlo en el filtro de comprados ----------
    await deseado.locator('[data-accion="comprar"]').click();
    await page.waitForFunction(
      () => document.querySelectorAll('#wishlist-lista article.deseo').length === 0,
      undefined,
      { timeout: 20000 }
    );
    await page.waitForFunction(
      () => document.getElementById('wishlist-contador')?.textContent === '0 ítems pendientes',
      undefined,
      { timeout: 20000 }
    );

    const { rows: comprados } = await poolMemoria.query(
      'SELECT bought_at FROM wishlist_items WHERE id = $1',
      [deseadoId]
    );
    assert.notEqual(comprados[0].bought_at, null);

    await page.click('[data-bought="true"]');
    assert.equal(await page.getAttribute('[data-bought="true"]', 'aria-pressed'), 'true');
    assert.equal(await page.getAttribute('[data-bought="false"]', 'aria-pressed'), 'false');
    await page.waitForFunction(
      () => document.querySelectorAll('#wishlist-lista article.deseo').length === 1,
      undefined,
      { timeout: 20000 }
    );
    await page.waitForFunction(
      () => document.getElementById('wishlist-contador')?.textContent === '1 ítem comprados',
      undefined,
      { timeout: 20000 }
    );
    const comprado = page.locator('#wishlist-lista article.deseo').first();
    assert.match(await comprado.getAttribute('class'), /deseo--comprado/);
    assert.match(await comprado.locator('.deseo__estado').textContent(), /^Comprado el /);
    assert.equal(await comprado.locator('[data-accion="comprar"]').count(), 0);
    assert.equal(await comprado.locator('[data-accion="reabrir"]').count(), 1);

    // ---------- Eliminación con el diálogo de confirmación ----------
    await comprado.locator('[data-accion="eliminar"]').click();
    const dialogo = page.locator('dialog.confirmacion[open]');
    await dialogo.waitFor({ timeout: 10000 });
    assert.equal(await dialogo.getAttribute('aria-modal'), 'true');
    assert.equal((await page.locator('#confirmacion-titulo').innerText()).trim(), 'Eliminar de la lista');
    assert.match(await dialogo.innerText(), /La mano izquierda de la oscuridad/);
    await dialogo.locator('[data-accion="aceptar"]').click();

    await page.waitForFunction(
      () => document.querySelectorAll('#wishlist-lista article.deseo').length === 0,
      undefined,
      { timeout: 20000 }
    );
    await page.waitForFunction(
      () => document.getElementById('wishlist-contador')?.textContent === '0 ítems comprados',
      undefined,
      { timeout: 20000 }
    );
    const { rows: eliminados } = await poolMemoria.query(
      'SELECT COUNT(*)::int AS total FROM wishlist_items WHERE user_id = $1',
      [usuario.id]
    );
    assert.equal(eliminados[0].total, 0);

    assertSinErroresDePagina(diagnostico, 'lista de deseos');
  }
);

test(
  '10. los préstamos registran, pintan el estado en el catálogo, se devuelven y dejan historial',
  { timeout: 120000 },
  async (t) => {
    const usuario = await crearUsuarioE2E({
      email: 'prestamos.e2e@example.com',
      name: 'Lectora Préstamos',
    });
    const libro = await crearLibroE2E({
      userId: usuario.id,
      title: 'Cien años de soledad',
      author: 'Gabriel García Márquez',
      genre: 'Ficción',
      status: 'leido',
      rating: 5,
    });
    const fechaHoy = fechaLocalISO();
    const fechaVencimiento = fechaLocalISO(30);
    const fechaVencida = fechaLocalISO(-2);

    const contexto = await crearContexto();
    t.after(() => contexto.close());
    const page = await contexto.newPage();
    const diagnostico = vigilarPagina(page);

    await iniciarSesion(page, usuario.email, usuario.password);
    await page.goto(`${baseUrl}/edit-item.html?id=${libro.id}`, { waitUntil: 'load' });
    await page.waitForSelector('#form-editar:not([hidden])', { timeout: 20000 });

    // ---------- Panel de préstamos accesible ----------
    assert.equal((await page.locator('#prestamos-titulo').textContent()).trim(), 'Préstamos');
    assert.equal(await page.getAttribute('#prestamos-libro', 'aria-labelledby'), 'prestamos-titulo');
    assert.equal(await page.locator('label[for="loaned_to"]').count(), 1);
    assert.match(await page.locator('label[for="loaned_to"]').textContent(), /¿A quién\?/);
    assert.equal(await page.locator('label[for="loaned_at"]').count(), 1);
    assert.equal(await page.locator('label[for="due_date"]').count(), 1);
    assert.match(await page.locator('label[for="due_date"]').textContent(), /Vence/);
    assert.notEqual(await page.locator('#loaned_to').getAttribute('required'), null);
    assert.notEqual(await page.locator('#due_date').getAttribute('required'), null);
    assert.equal(await page.getAttribute('#loaned_to', 'aria-describedby'), 'loaned_to-error');
    assert.equal(await page.getAttribute('#loaned_to-error', 'aria-live'), 'polite');
    assert.equal(await page.getAttribute('#due_date-error', 'aria-live'), 'polite');
    assert.equal(await page.getAttribute('#prestamos-error', 'role'), 'alert');
    assert.equal(await page.getAttribute('#prestamos-lista', 'aria-live'), 'polite');

    await page.waitForFunction(
      () => {
        const lista = document.getElementById('prestamos-lista');
        return (
          lista !== null &&
          !lista.hasAttribute('aria-busy') &&
          /Todavía no registraste préstamos/.test(lista.textContent)
        );
      },
      undefined,
      { timeout: 20000 }
    );

    // Fechas por defecto: hoy y catorce días después.
    assert.equal(await page.inputValue('#loaned_at'), fechaHoy);
    assert.equal(await page.inputValue('#due_date'), fechaLocalISO(14));

    // ---------- Validación accesible: falta la persona ----------
    await page.fill('#loaned_to', '');
    await page.click('#btn-prestar');
    await page.waitForSelector('#loaned_to[aria-invalid="true"]', { timeout: 10000 });
    assert.match(
      await page.locator('#loaned_to-error').innerText(),
      /El nombre de la persona es obligatorio/
    );
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'loaned_to');

    // ---------- Alta del préstamo desde la ficha del libro ----------
    await page.fill('#loaned_to', 'Ana Pérez');
    await page.fill('#loaned_at', fechaHoy);
    await page.fill('#due_date', fechaVencimiento);
    await page.fill('#loan_notes', 'Lo devuelve después de las vacaciones.');
    await page.click('#btn-prestar');

    await page.locator('.toast__texto', { hasText: 'Préstamo registrado' }).waitFor({ timeout: 20000 });
    await page.waitForFunction(
      () => document.querySelectorAll('#prestamos-lista article.prestamo').length === 1,
      undefined,
      { timeout: 20000 }
    );
    const activo = page.locator('#prestamos-lista article.prestamo').first();
    assert.equal((await activo.locator('.prestamo__persona').innerText()).trim(), 'Ana Pérez');
    assert.match(await activo.locator('.prestamo__fechas').innerText(), /^Desde el /);
    assert.match(await activo.locator('.prestamo__fechas').innerText(), /Vence el /);
    assert.match(await activo.locator('.prestamo__notas').innerText(), /vacaciones/);
    assert.equal((await activo.locator('.insignia').textContent()).trim(), 'En préstamo');
    assert.equal(await activo.locator('[data-devolver]').count(), 1);

    const { rows: prestamosCreados } = await poolMemoria.query(
      'SELECT id, book_id, loaned_to, due_date, returned_at FROM loans WHERE user_id = $1',
      [usuario.id]
    );
    assert.equal(prestamosCreados.length, 1);
    const prestamoId = prestamosCreados[0].id;
    assert.equal(prestamosCreados[0].book_id, libro.id);
    assert.equal(prestamosCreados[0].loaned_to, 'Ana Pérez');
    assert.equal(fechaComoISO(prestamosCreados[0].due_date), fechaVencimiento);
    assert.equal(prestamosCreados[0].returned_at, null);

    // ---------- Badge del catálogo: en préstamo ----------
    await page.goto(`${baseUrl}/items.html`, { waitUntil: 'load' });
    await esperarLibros(page, 1);
    const tarjeta = page.locator('#books-container article.libro', { hasText: 'Cien años de soledad' });
    assert.equal(await tarjeta.count(), 1);
    const badge = tarjeta.locator('.libro__prestamo');
    await badge.waitFor({ timeout: 20000 });
    assert.match(await badge.getAttribute('class'), /libro__prestamo--active/);
    assert.equal((await badge.locator('.insignia').textContent()).trim(), 'En préstamo');
    assert.match(await badge.innerText(), /Ana Pérez/);
    assert.match(await badge.innerText(), /Vence el /);

    // ---------- Devolución desde el historial del libro ----------
    await page.goto(`${baseUrl}/edit-item.html?id=${libro.id}`, { waitUntil: 'load' });
    await page.waitForSelector('#form-editar:not([hidden])', { timeout: 20000 });
    await page.waitForFunction(
      () => document.querySelectorAll('#prestamos-lista article.prestamo').length === 1,
      undefined,
      { timeout: 20000 }
    );
    await page.locator('#prestamos-lista [data-devolver]').click();

    const dialogoDevolucion = page.locator('dialog.confirmacion[open]');
    await dialogoDevolucion.waitFor({ timeout: 10000 });
    assert.equal(
      (await page.locator('#confirmacion-titulo').innerText()).trim(),
      'Marcar préstamo como devuelto'
    );
    await dialogoDevolucion.locator('[data-accion="aceptar"]').click();

    await page.waitForFunction(
      () =>
        document.querySelector('#prestamos-lista article.prestamo .insignia')?.textContent.trim() ===
        'Devuelto',
      undefined,
      { timeout: 20000 }
    );
    const devuelto = page.locator('#prestamos-lista article.prestamo').first();
    assert.match(await devuelto.locator('.prestamo__fechas').innerText(), /Devuelto el /);
    assert.equal(await devuelto.locator('[data-devolver]').count(), 0);

    const { rows: prestamoDevuelto } = await poolMemoria.query(
      'SELECT returned_at FROM loans WHERE id = $1',
      [prestamoId]
    );
    assert.notEqual(prestamoDevuelto[0].returned_at, null);

    // ---------- Historial por libro y filtros de estado por API ----------
    const historial = await page.evaluate(async (bookId) => {
      const respuesta = await fetch(`/api/loans?book_id=${bookId}&limit=100`, {
        headers: { Accept: 'application/json' },
      });
      return { status: respuesta.status, cuerpo: await respuesta.json() };
    }, libro.id);
    assert.equal(historial.status, 200);
    assert.equal(historial.cuerpo.meta.total, 1);
    assert.equal(historial.cuerpo.data[0].book_title, 'Cien años de soledad');
    assert.equal(historial.cuerpo.data[0].loaned_to, 'Ana Pérez');
    assert.equal(historial.cuerpo.data[0].due_date, fechaVencimiento);
    assert.equal(historial.cuerpo.data[0].state, 'returned');

    const activosApi = await page.evaluate(async () => {
      const respuesta = await fetch('/api/loans?state=active&limit=100', {
        headers: { Accept: 'application/json' },
      });
      return { status: respuesta.status, cuerpo: await respuesta.json() };
    });
    assert.equal(activosApi.status, 200);
    assert.equal(activosApi.cuerpo.meta.total, 0);

    // ---------- El catálogo ya no muestra ese préstamo ----------
    await page.goto(`${baseUrl}/items.html`, { waitUntil: 'load' });
    await esperarLibros(page, 1);
    assert.equal(await page.locator('#books-container .libro__prestamo').count(), 0);

    // ---------- Un préstamo vencido pinta el estado «Vencido» ----------
    await page.goto(`${baseUrl}/edit-item.html?id=${libro.id}`, { waitUntil: 'load' });
    await page.waitForSelector('#form-editar:not([hidden])', { timeout: 20000 });
    await page.waitForFunction(
      () => document.querySelectorAll('#prestamos-lista article.prestamo').length === 1,
      undefined,
      { timeout: 20000 }
    );
    await page.fill('#loaned_to', 'Beto Ruiz');
    await page.fill('#due_date', fechaVencida);
    await page.click('#btn-prestar');
    await page.waitForFunction(
      () => document.querySelectorAll('#prestamos-lista article.prestamo').length === 2,
      undefined,
      { timeout: 20000 }
    );
    const vencido = page.locator('#prestamos-lista article.prestamo').first();
    assert.match(await vencido.getAttribute('class'), /prestamo--overdue/);
    assert.equal((await vencido.locator('.insignia').textContent()).trim(), 'Vencido');

    const vencidosApi = await page.evaluate(async () => {
      const respuesta = await fetch('/api/loans?state=overdue&limit=100', {
        headers: { Accept: 'application/json' },
      });
      return { status: respuesta.status, cuerpo: await respuesta.json() };
    });
    assert.equal(vencidosApi.status, 200);
    assert.equal(vencidosApi.cuerpo.meta.total, 1);
    assert.equal(vencidosApi.cuerpo.data[0].loaned_to, 'Beto Ruiz');

    await page.goto(`${baseUrl}/items.html`, { waitUntil: 'load' });
    await esperarLibros(page, 1);
    const badgeVencido = page.locator('#books-container .libro__prestamo');
    await badgeVencido.waitFor({ timeout: 20000 });
    assert.match(await badgeVencido.getAttribute('class'), /libro__prestamo--overdue/);
    assert.equal((await badgeVencido.locator('.insignia').textContent()).trim(), 'Vencido');
    assert.match(await badgeVencido.innerText(), /Beto Ruiz/);

    assertSinErroresDePagina(diagnostico, 'préstamos');
  }
);

test(
  '11. portada local: subir desde el alta, verla en la tarjeta y quitarla desde la edición',
  { timeout: 120000 },
  async (t) => {
    const usuario = await crearUsuarioE2E({
      email: 'portadas.e2e@example.com',
      name: 'Lectora Portadas',
    });
    const contexto = await crearContexto();
    t.after(() => contexto.close());
    const page = await contexto.newPage();
    const diagnostico = vigilarPagina(page);

    await iniciarSesion(page, usuario.email, usuario.password);
    await page.goto(`${baseUrl}/create-item.html`, { waitUntil: 'load' });
    await page.waitForSelector('#book-form');

    // Un archivo que no es imagen se rechaza en el navegador, sin enviar.
    await page.fill('#title', 'Meditaciones ilustradas');
    await page.fill('#author', 'Marco Aurelio');
    await page.setInputFiles('#cover_file', {
      name: 'portada.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('esto no es una imagen'),
    });
    await page.waitForSelector('#cover_file[aria-invalid="true"]', { timeout: 10000 });
    assert.match(await page.locator('#cover_file-error').innerText(), /PNG, JPEG o WebP/);

    // Una imagen real se previsualiza y viaja con el alta.
    const rutaJpg = path.join(
      __dirname,
      '..',
      '..',
      '..',
      'frontend',
      'assets',
      'img',
      'portadas',
      'arte-guerra.jpg'
    );
    await page.setInputFiles('#cover_file', rutaJpg);
    await page.waitForFunction(
      () => String(document.querySelector('#portada-preview')?.src || '').startsWith('data:image/'),
      undefined,
      { timeout: 10000 }
    );
    await page.click('#btn-guardar');
    await page.waitForURL('**/items.html', { timeout: 20000 });
    await esperarLibros(page, 1);

    // La tarjeta muestra la portada servida por la API, no el placeholder.
    await page.waitForFunction(
      () => {
        const imagen = document.querySelector('#books-container .portada__imagen');
        return (
          imagen !== null &&
          imagen.complete &&
          imagen.naturalWidth > 0 &&
          /\/api\/books\/\d+\/cover$/.test(imagen.src)
        );
      },
      undefined,
      { timeout: 20000 }
    );

    const { rows } = await poolMemoria.query('SELECT id, cover_path, cover_url FROM books WHERE title = $1', [
      'Meditaciones ilustradas',
    ]);
    assert.equal(rows.length, 1);
    const libro = rows[0];
    assert.match(libro.cover_path, new RegExp(`^${usuario.id}/${libro.id}\\.(jpg|png|webp)$`));
    assert.equal(libro.cover_url, '', 'La URL heredada no se usa para la portada subida');
    assert.equal(fs.existsSync(path.join(DIRECTORIO_PORTADAS_E2E, libro.cover_path)), true);

    // La respuesta trae el MIME del archivo y una caché privada.
    const respuesta = await page.evaluate(async (id) => {
      const respuestaPortada = await fetch(`/api/books/${id}/cover`);
      return {
        status: respuestaPortada.status,
        tipo: respuestaPortada.headers.get('content-type'),
        cache: respuestaPortada.headers.get('cache-control'),
      };
    }, libro.id);
    assert.equal(respuesta.status, 200);
    assert.equal(respuesta.tipo, 'image/jpeg');
    assert.match(respuesta.cache, /private/);

    // Otro usuario no ve la portada: la propiedad responde 404.
    const otra = await crearUsuarioE2E({
      email: 'ajena.portadas@example.com',
      name: 'Otra Lectora',
    });
    const contextoAjeno = await crearContexto();
    t.after(() => contextoAjeno.close());
    const pageAjeno = await contextoAjeno.newPage();
    await iniciarSesion(pageAjeno, otra.email, otra.password);
    const statusAjeno = await pageAjeno.evaluate(
      async (id) => (await fetch(`/api/books/${id}/cover`)).status,
      libro.id
    );
    assert.equal(statusAjeno, 404);

    // En edición, la vista previa usa la portada actual y el botón la borra.
    await page.goto(`${baseUrl}/edit-item.html?id=${libro.id}`, { waitUntil: 'load' });
    await page.waitForSelector('#form-editar:not([hidden])', { timeout: 20000 });
    await page.waitForFunction(
      () => {
        const imagen = document.querySelector('#portada-preview');
        return (
          imagen !== null &&
          imagen.complete &&
          imagen.naturalWidth > 0 &&
          /\/api\/books\/\d+\/cover$/.test(imagen.src)
        );
      },
      undefined,
      { timeout: 20000 }
    );

    await page.click('#btn-quitar-portada');
    const dialogo = page.locator('dialog.confirmacion[open]');
    await dialogo.waitFor({ timeout: 10000 });
    await dialogo.locator('[data-accion="aceptar"]').click();

    await page.waitForFunction(
      () =>
        String(document.querySelector('#portada-preview')?.src || '').endsWith('/portada-placeholder.svg'),
      undefined,
      { timeout: 20000 }
    );
    assert.equal(await page.locator('#btn-quitar-portada').isHidden(), true);
    assert.equal(fs.existsSync(path.join(DIRECTORIO_PORTADAS_E2E, libro.cover_path)), false);

    const { rows: sinPortada } = await poolMemoria.query('SELECT cover_path FROM books WHERE id = $1', [
      libro.id,
    ]);
    assert.equal(sinPortada[0].cover_path, '');

    // El catálogo vuelve al placeholder cuando no hay portada.
    await page.goto(`${baseUrl}/items.html`, { waitUntil: 'load' });
    await esperarLibros(page, 1);
    await page.waitForFunction(
      () =>
        String(document.querySelector('#books-container .portada__imagen')?.src || '').endsWith(
          '/portada-placeholder.svg'
        ),
      undefined,
      { timeout: 20000 }
    );

    assertSinErroresDePagina(diagnostico, 'portada local');
  }
);
