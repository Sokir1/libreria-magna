// ============================================================
// test/unit/statsController.test.js
// Pruebas del endpoint de estadísticas: el controlador responde
// 200 con el resumen (incluidas las claves temporales) usando la
// sesión como fuente del userId, y la ruta real corta con 401
// antes de tocar PostgreSQL cuando no hay sesión.
//
// /api/books/stats es un recurso único, no una lista: conserva su
// contrato `{ stats }` en vez del sobre `{ data, meta }`.
// ============================================================
'use strict';

process.env.SESSION_SECRET = 'secreto-de-pruebas-unitarias-con-mas-de-32-caracteres';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const app = require('../../app');
const bookController = require('../../controllers/bookController');
const bookService = require('../../services/bookService');

const USUARIO = { id: 7, role: 'user' };

function crearRes() {
  const res = {
    statusCode: 200,
    cuerpo: undefined,
    status(codigo) {
      res.statusCode = codigo;
      return res;
    },
    json(cuerpo) {
      res.cuerpo = cuerpo;
      return res;
    },
  };
  return res;
}

function crearReq({ user = USUARIO } = {}) {
  return { session: { user }, id: 'req-stats' };
}

test('getStats responde 200 con el resumen y las estadísticas temporales', async (t) => {
  const stats = {
    totalBooks: 4,
    byStatus: { por_leer: 1, leyendo: 0, leido: 3, abandonado: 0 },
    averageRating: 4.5,
    topGenres: [{ genre: 'Ficción', count: 3 }],
    recentCompleted: [],
    temporal: {
      currentYear: 2026,
      previousYear: 2025,
      completedByYear: [{ year: 2026, count: 2 }],
      completedByMonth: [{ month: 3, count: 1 }],
      pagesRead: { total: 900, thisYear: 600, lastYear: 300, byYear: [] },
      averageRatingByGenre: [{ genre: 'Ficción', averageRating: 4.5, count: 2 }],
      yearComparison: {
        currentYear: 2026,
        previousYear: 2025,
        completedThisYear: 2,
        completedLastYear: 1,
        delta: 1,
      },
      readingStreakDays: 2,
    },
  };
  const llamada = t.mock.method(bookService, 'getStats', async () => stats);
  const res = crearRes();

  await bookController.getStats(crearReq(), res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.cuerpo, { stats });
  assert.equal(res.cuerpo.stats.temporal.yearComparison.delta, 1);
  assert.deepEqual(llamada.mock.calls[0].arguments, [USUARIO.id]);
});

test('la ruta de estadísticas responde 401 sin sesión', async () => {
  const respuesta = await request(app).get('/api/books/stats');

  assert.equal(respuesta.status, 401);
  assert.equal(respuesta.body.error, 'Debes iniciar sesión para acceder');
});
