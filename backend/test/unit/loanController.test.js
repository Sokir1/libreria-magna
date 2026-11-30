// ============================================================
// test/unit/loanController.test.js
// Pruebas unitarias de loanController con el servicio sustituido
// por mocks, más un 401 real de la ruta sin sesión.
//
// Cubren el contrato {data, meta}, la propiedad (libro/préstamo
// ajeno => 404), el 409 de una devolución repetida y el id de la
// sesión como dueño del préstamo.
// ============================================================
'use strict';

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = 'secreto-de-pruebas-unitarias-con-mas-de-32-caracteres';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const app = require('../../app');
const loanController = require('../../controllers/loanController');
const loanService = require('../../services/loanService');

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

function crearReq({ query = {}, params = {}, body = {}, user = { id: 7, role: 'user' } } = {}) {
  return {
    query,
    params,
    body,
    session: { user },
    id: 'req-unit',
  };
}

const PRESTAMO = {
  id: 3,
  user_id: 7,
  book_id: 5,
  loaned_to: 'Ana',
  due_date: '2026-12-31',
  returned_at: null,
  notes: '',
  state: 'active',
};

// ------------------------------------------------------------
// Ruta protegida
// ------------------------------------------------------------
test('GET /api/loans sin sesión responde 401', async () => {
  const respuesta = await request(app).get('/api/loans').set('Accept', 'application/json');

  assert.equal(respuesta.status, 401);
  assert.match(respuesta.body.error, /sesión/i);
});

// ------------------------------------------------------------
// Listado
// ------------------------------------------------------------
test('getLoans responde el contrato {data, meta} y usa el usuario de la sesión', async (t) => {
  const llamada = t.mock.method(loanService, 'getLoans', async () => ({
    rows: [PRESTAMO],
    total: 1,
  }));
  const res = crearRes();

  await loanController.getLoans(
    crearReq({
      query: { page: 1, limit: 20, state: 'active', book_id: 5 },
      user: { id: 7, role: 'user' },
    }),
    res
  );

  assert.deepEqual(llamada.mock.calls[0].arguments[0], {
    userId: 7,
    page: 1,
    limit: 20,
    state: 'active',
    book_id: 5,
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.cuerpo, {
    data: [PRESTAMO],
    meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
  });
  assert.equal(res.cuerpo.books, undefined, 'el listado de préstamos no usa alias heredados');
});

// ------------------------------------------------------------
// Alta y propiedad del libro
// ------------------------------------------------------------
test('createLoan toma el dueño de la sesión e ignora user_id del body', async (t) => {
  const llamada = t.mock.method(loanService, 'createLoan', async () => PRESTAMO);
  const res = crearRes();

  await loanController.createLoan(
    crearReq({
      body: {
        book_id: 5,
        loaned_to: 'Ana',
        due_date: '2026-12-31',
        user_id: 999,
      },
      user: { id: 7, role: 'user' },
    }),
    res
  );

  assert.deepEqual(llamada.mock.calls[0].arguments[0], {
    book_id: 5,
    loaned_to: 'Ana',
    due_date: '2026-12-31',
    user_id: 999,
    userId: 7,
  });
  assert.equal(res.statusCode, 201);
  assert.equal(res.cuerpo.message, 'Préstamo registrado');
  assert.deepEqual(res.cuerpo.loan, PRESTAMO);
});

test('createLoan responde 404 si el libro no existe o es de otra persona', async (t) => {
  t.mock.method(loanService, 'createLoan', async () => null);
  const res = crearRes();

  await loanController.createLoan(
    crearReq({
      body: { book_id: 99, loaned_to: 'Ana', due_date: '2026-12-31' },
      user: { id: 7, role: 'user' },
    }),
    res
  );

  assert.equal(res.statusCode, 404);
  assert.deepEqual(res.cuerpo, { error: 'Libro no encontrado', requestId: 'req-unit' });
});

// ------------------------------------------------------------
// Edición del vencimiento
// ------------------------------------------------------------
test('updateLoan responde 404 para un préstamo ajeno o inexistente', async (t) => {
  t.mock.method(loanService, 'updateLoan', async () => null);
  const res = crearRes();

  await loanController.updateLoan(
    crearReq({ params: { id: 3 }, body: { due_date: '2026-12-31' }, user: { id: 7 } }),
    res
  );

  assert.equal(res.statusCode, 404);
  assert.deepEqual(res.cuerpo, { error: 'Préstamo no encontrado', requestId: 'req-unit' });
});

test('updateLoan devuelve el préstamo con el vencimiento extendido', async (t) => {
  const actualizado = { ...PRESTAMO, due_date: '2027-01-15' };
  const llamada = t.mock.method(loanService, 'updateLoan', async () => actualizado);
  const res = crearRes();

  await loanController.updateLoan(
    crearReq({ params: { id: 3 }, body: { due_date: '2027-01-15' }, user: { id: 7 } }),
    res
  );

  assert.deepEqual(llamada.mock.calls[0].arguments, [3, { userId: 7, datos: { due_date: '2027-01-15' } }]);
  assert.equal(res.statusCode, 200);
  assert.equal(res.cuerpo.message, 'Préstamo actualizado');
  assert.deepEqual(res.cuerpo.loan, actualizado);
});

test('createLoan traduce un dato demasiado largo (22001) a 400', async (t) => {
  t.mock.method(loanService, 'createLoan', async () => {
    throw Object.assign(new Error('value too long'), { code: '22001' });
  });
  const res = crearRes();

  await loanController.createLoan(
    crearReq({
      body: { book_id: 5, loaned_to: 'x'.repeat(121), due_date: '2026-12-31' },
      user: { id: 7 },
    }),
    res
  );

  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.cuerpo, {
    error: 'Alguno de los datos supera el largo permitido',
    requestId: 'req-unit',
  });
});

// ------------------------------------------------------------
// Devolución
// ------------------------------------------------------------
test('returnLoan marca la devolución y pasa la fecha opcional', async (t) => {
  const devuelto = { ...PRESTAMO, returned_at: '2026-11-30T12:00:00.000Z', state: 'returned' };
  const llamada = t.mock.method(loanService, 'returnLoan', async () => devuelto);
  const res = crearRes();

  await loanController.returnLoan(
    crearReq({
      params: { id: 3 },
      body: { returned_at: '2026-11-30' },
      user: { id: 7 },
    }),
    res
  );

  assert.deepEqual(llamada.mock.calls[0].arguments, [3, { userId: 7, returned_at: '2026-11-30' }]);
  assert.equal(res.statusCode, 200);
  assert.equal(res.cuerpo.message, 'Préstamo devuelto');
  assert.deepEqual(res.cuerpo.loan, devuelto);
});

test('returnLoan traduce LOAN_ALREADY_RETURNED a 409', async (t) => {
  const error = Object.assign(new Error('El préstamo ya fue devuelto'), {
    code: 'LOAN_ALREADY_RETURNED',
    status: 409,
  });
  t.mock.method(loanService, 'returnLoan', async () => {
    throw error;
  });
  const res = crearRes();

  await loanController.returnLoan(crearReq({ params: { id: 3 }, user: { id: 7 } }), res);

  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.cuerpo, { error: 'El préstamo ya fue devuelto', requestId: 'req-unit' });
});

test('returnLoan responde 404 para un préstamo ajeno o inexistente', async (t) => {
  t.mock.method(loanService, 'returnLoan', async () => null);
  const res = crearRes();

  await loanController.returnLoan(crearReq({ params: { id: 3 }, user: { id: 7 } }), res);

  assert.equal(res.statusCode, 404);
  assert.deepEqual(res.cuerpo, { error: 'Préstamo no encontrado', requestId: 'req-unit' });
});
