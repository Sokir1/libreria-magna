// ============================================================
// test/unit/loanService.test.js
// Pruebas del servicio de préstamos contra test/helpers/fakePool.js
// y de los esquemas zod que usan las rutas. No se abre ninguna
// conexión real: cada consulta queda registrada.
//
// Cubren CRUD, propiedad por usuario, vencido vs devuelto,
// paginación {data, meta} y las validaciones de entrada.
// ============================================================
'use strict';

// config/env.js exige SESSION_SECRET al importarse (vía config/db.js).
process.env.SESSION_SECRET = 'secreto-de-pruebas-unitarias-con-mas-de-32-caracteres';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { crearFakePool } = require('../helpers/fakePool');
const db = require('../../config/db');
const loanService = require('../../services/loanService');
const { prestamoCrear, prestamoActualizar, prestamoDevolucion, consultaPrestamos } = require('../../schemas');

let pool;

beforeEach(() => {
  pool = crearFakePool();
  db.setPoolForTests(pool);
});

afterEach(() => {
  db.resetPoolForTests();
});

/** SQL de la llamada `indice`, con espacios normalizados para leerlo mejor. */
function sql(indice) {
  return pool.llamadas[indice].sql.replace(/\s+/g, ' ').trim();
}

// ------------------------------------------------------------
// Listado paginado y filtros
// ------------------------------------------------------------
test('getLoans pagina por usuario y proyecta el estado calculado', async () => {
  pool.setNextResult([{ total: 12 }]);
  pool.setNextResult([{ id: 1, book_id: 3, loaned_to: 'Ana', state: 'overdue' }]);

  const resultado = await loanService.getLoans({
    userId: 7,
    page: 2,
    limit: 5,
    state: 'active',
  });

  assert.equal(pool.llamadas.length, 2);

  assert.equal(
    sql(0),
    'SELECT COUNT(*)::int AS total FROM loans l WHERE l.user_id = $1 AND l.returned_at IS NULL'
  );
  assert.deepEqual(pool.llamadas[0].params, [7]);

  assert.match(sql(1), /^SELECT l\.id, l\.user_id, l\.book_id, l\.loaned_to, l\.loaned_at,/);
  assert.match(
    sql(1),
    /to_char\(l\.due_date, 'YYYY-MM-DD'\) AS due_date, l\.returned_at, l\.notes, CASE WHEN l\.returned_at IS NOT NULL THEN 'returned' WHEN l\.due_date < CURRENT_DATE THEN 'overdue' ELSE 'active' END AS state/
  );
  assert.match(sql(1), /FROM loans l JOIN books b ON b\.id = l\.book_id AND b\.user_id = l\.user_id/);
  assert.match(sql(1), /WHERE l\.user_id = \$1 AND l\.returned_at IS NULL/);
  assert.match(sql(1), /ORDER BY l\.loaned_at DESC, l\.id DESC LIMIT \$2 OFFSET \$3$/);
  assert.deepEqual(pool.llamadas[1].params, [7, 5, 5]);

  assert.deepEqual(resultado, {
    rows: [{ id: 1, book_id: 3, loaned_to: 'Ana', state: 'overdue' }],
    total: 12,
    page: 2,
    limit: 5,
  });
});

test('getLoans usa paginación por defecto y no exige estado', async () => {
  pool.setNextResult([{ total: 0 }]);
  pool.setNextResult([]);

  const resultado = await loanService.getLoans({ userId: 3 });

  assert.equal(sql(0), 'SELECT COUNT(*)::int AS total FROM loans l WHERE l.user_id = $1');
  assert.match(sql(1), /ORDER BY l\.loaned_at DESC, l\.id DESC LIMIT \$2 OFFSET \$3$/);
  assert.deepEqual(pool.llamadas[1].params, [3, 20, 0]);
  assert.deepEqual(resultado, { rows: [], total: 0, page: 1, limit: 20 });
});

test('getLoans filtra vencidos, devueltos y el historial de un libro', async () => {
  pool.setNextResult([{ total: 1 }]);
  pool.setNextResult([{ id: 9, state: 'overdue' }]);

  await loanService.getLoans({ userId: 4, state: 'overdue' });
  assert.match(sql(0), /l\.user_id = \$1 AND l\.returned_at IS NULL AND l\.due_date < CURRENT_DATE/);
  assert.deepEqual(pool.llamadas[0].params, [4]);

  pool.reset();
  pool.setNextResult([{ total: 1 }]);
  pool.setNextResult([{ id: 9, state: 'returned' }]);
  await loanService.getLoans({ userId: 4, state: 'returned' });
  assert.match(sql(0), /l\.user_id = \$1 AND l\.returned_at IS NOT NULL/);

  pool.reset();
  pool.setNextResult([{ total: 1 }]);
  pool.setNextResult([{ id: 9 }]);
  await loanService.getLoans({ userId: 4, book_id: 9 });
  assert.ok(sql(0).endsWith('WHERE l.user_id = $1 AND l.book_id = $2'), sql(0));
  assert.deepEqual(pool.llamadas[0].params, [4, 9]);
  assert.deepEqual(pool.llamadas[1].params, [4, 9, 20, 0]);
});

test('getLoans ignora estados fuera de la lista blanca (incluso claves heredadas)', async () => {
  for (const state of ['', 'active; DROP TABLE loans; --', '__proto__', 'constructor']) {
    pool.reset();
    pool.setNextResult([{ total: 0 }]);
    pool.setNextResult([]);

    await loanService.getLoans({ userId: 1, state });

    assert.equal(sql(0), 'SELECT COUNT(*)::int AS total FROM loans l WHERE l.user_id = $1');
    assert.ok(!sql(0).includes('DROP TABLE'));
    assert.ok(!sql(1).includes('DROP TABLE'));
  }
});

// ------------------------------------------------------------
// Alta y propiedad del libro
// ------------------------------------------------------------
test('createLoan inserta solo si el libro pertenece al usuario', async () => {
  const fila = {
    id: 3,
    user_id: 7,
    book_id: 5,
    loaned_to: 'Ana',
    due_date: '2026-01-24',
    returned_at: null,
    state: 'overdue',
  };
  pool.setNextResult([fila]);

  const prestamo = await loanService.createLoan({
    userId: 7,
    book_id: 5,
    loaned_to: 'Ana',
    loaned_at: new Date('2026-01-10T00:00:00.000Z'),
    due_date: new Date('2026-01-24T00:00:00.000Z'),
  });

  assert.deepEqual(prestamo, fila);
  assert.match(
    sql(0),
    /^INSERT INTO loans \(user_id, book_id, loaned_to, loaned_at, due_date, notes\) SELECT b\.user_id, b\.id, \$3, COALESCE\(\$4::timestamp, CURRENT_TIMESTAMP\), \$5::date, \$6 FROM books b WHERE b\.id = \$1 AND b\.user_id = \$2 RETURNING/
  );
  assert.match(sql(0), /WHEN due_date < CURRENT_DATE THEN 'overdue'/);
  assert.deepEqual(pool.llamadas[0].params, [5, 7, 'Ana', '2026-01-10', '2026-01-24', '']);
});

test('createLoan usa CURRENT_TIMESTAMP sin loaned_at y devuelve null si el libro es ajeno', async () => {
  pool.setNextResult([{ id: 3 }]);

  await loanService.createLoan({
    userId: 7,
    book_id: 5,
    loaned_to: 'Ana',
    due_date: new Date('2026-01-24T00:00:00.000Z'),
    notes: 'Devolver el lunes',
  });

  assert.equal(pool.llamadas[0].params[3], null);
  assert.deepEqual(pool.llamadas[0].params, [5, 7, 'Ana', null, '2026-01-24', 'Devolver el lunes']);

  // El INSERT ... SELECT no devuelve filas cuando el libro es de otro usuario.
  pool.reset();
  const prestamo = await loanService.createLoan({
    userId: 7,
    book_id: 5,
    loaned_to: 'Ana',
    due_date: new Date('2026-01-24T00:00:00.000Z'),
  });
  assert.equal(prestamo, null);
});

/** fechaISO solo transforma Date; una cadena ya formateada se conserva. */
test('fechaISO deja intactas las fechas que no son Date', () => {
  assert.equal(loanService.fechaISO('2026-01-10'), '2026-01-10');
  assert.equal(loanService.fechaISO(undefined), undefined);
});

test('createLoan rechaza altas incompletas sin tocar la base', async () => {
  assert.equal(await loanService.createLoan({ userId: 7, book_id: 5 }), null);
  assert.equal(
    await loanService.createLoan({
      userId: 7,
      book_id: 5,
      loaned_to: 'Ana',
      due_date: null,
    }),
    null
  );
  assert.equal(pool.llamadas.length, 0);
});

// ------------------------------------------------------------
// Edición del vencimiento
// ------------------------------------------------------------
test('updateLoan solo actualiza campos editables y exige propiedad', async () => {
  const fila = { id: 3, loaned_to: 'Luis', due_date: '2026-12-31', state: 'active' };
  pool.setNextResult([fila]);

  const actualizado = await loanService.updateLoan(3, {
    userId: 7,
    datos: {
      notes: 'Extendido',
      due_date: new Date('2026-12-31T00:00:00.000Z'),
      loaned_to: 'Luis',
      // Campos que el PUT no debe poder cambiar:
      user_id: 999,
      book_id: 999,
      returned_at: new Date('2020-01-01T00:00:00.000Z'),
    },
  });

  assert.deepEqual(actualizado, fila);
  assert.match(
    sql(0),
    /^UPDATE loans SET loaned_to = \$1, due_date = \$2, notes = \$3 WHERE id = \$4 AND user_id = \$5 AND returned_at IS NULL RETURNING/
  );
  assert.deepEqual(pool.llamadas[0].params, ['Luis', '2026-12-31', 'Extendido', 3, 7]);
});

test('updateLoan devuelve null si no hay campos editables o el préstamo es ajeno', async () => {
  assert.equal(
    await loanService.updateLoan(3, {
      userId: 7,
      datos: { user_id: 9, book_id: 9, returned_at: new Date() },
    }),
    null
  );
  assert.equal(pool.llamadas.length, 0);

  // UPDATE sin filas + SELECT sin filas => ajeno o inexistente => 404.
  pool.setNextResult([]);
  pool.setNextResult([]);
  assert.equal(await loanService.updateLoan(3, { userId: 7, datos: { notes: 'x' } }), null);
  assert.equal(pool.llamadas.length, 2);
});

test('updateLoan rechaza con 409 un préstamo ya devuelto', async () => {
  pool.setNextResult([]);
  pool.setNextResult([{ id: 3 }]);

  await assert.rejects(
    () => loanService.updateLoan(3, { userId: 7, datos: { due_date: new Date() } }),
    (error) => error.code === 'LOAN_ALREADY_RETURNED' && error.status === 409
  );
});

// ------------------------------------------------------------
// Devolución
// ------------------------------------------------------------
test('returnLoan marca returned_at con la fecha actual o una explícita', async () => {
  pool.setNextResult([{ id: 8, returned_at: '2026-11-30T12:00:00.000Z', state: 'returned' }]);

  const devuelto = await loanService.returnLoan(8, { userId: 7 });
  assert.equal(devuelto.state, 'returned');
  assert.match(
    sql(0),
    /^UPDATE loans SET returned_at = COALESCE\(\$3::timestamp, CURRENT_TIMESTAMP\) WHERE id = \$1 AND user_id = \$2 AND returned_at IS NULL RETURNING/
  );
  assert.deepEqual(pool.llamadas[0].params, [8, 7, null]);

  pool.reset();
  pool.setNextResult([{ id: 8 }]);
  await loanService.returnLoan(8, {
    userId: 7,
    returned_at: new Date('2026-01-20T00:00:00.000Z'),
  });
  assert.deepEqual(pool.llamadas[0].params, [8, 7, '2026-01-20']);
});

test('returnLoan distingue devuelto (409) de ajeno (null)', async () => {
  pool.setNextResult([]);
  pool.setNextResult([{ id: 8 }]);

  await assert.rejects(
    () => loanService.returnLoan(8, { userId: 7 }),
    (error) => error.code === 'LOAN_ALREADY_RETURNED' && error.status === 409
  );

  pool.reset();
  pool.setNextResult([]);
  pool.setNextResult([]);
  assert.equal(await loanService.returnLoan(8, { userId: 7 }), null);
});

// ------------------------------------------------------------
// Validaciones zod
// ------------------------------------------------------------
test('prestamoCrear exige nombre, libro y vencimiento válidos', () => {
  const valido = prestamoCrear.safeParse({
    book_id: '12',
    loaned_to: '  Ana Pérez  ',
    due_date: '2026-11-30',
  });

  assert.equal(valido.success, true);
  assert.equal(valido.data.book_id, 12);
  assert.equal(valido.data.loaned_to, 'Ana Pérez');
  assert.equal(valido.data.notes, '');
  assert.equal(valido.data.loaned_at, undefined);
  assert.equal(valido.data.due_date.toISOString(), '2026-11-30T00:00:00.000Z');

  const invalidos = [
    { loaned_to: 'Ana', due_date: '2026-11-30' }, // falta book_id
    { book_id: 1, due_date: '2026-11-30' }, // falta loaned_to
    { book_id: 1, loaned_to: '   ', due_date: '2026-11-30' },
    { book_id: 1, loaned_to: 'x'.repeat(121), due_date: '2026-11-30' },
    { book_id: 1, loaned_to: 'Ana' }, // falta due_date
    { book_id: 1, loaned_to: 'Ana', due_date: '2026-02-30' },
    { book_id: 1, loaned_to: 'Ana', due_date: 'mañana' },
    { book_id: 1, loaned_to: 'Ana', due_date: '2026-11-30', notes: 'x'.repeat(2001) },
  ];
  for (const datos of invalidos) {
    assert.equal(prestamoCrear.safeParse(datos).success, false, `debería rechazar ${JSON.stringify(datos)}`);
  }
});

test('prestamoCrear descarta campos que no controla el usuario', () => {
  const resultado = prestamoCrear.safeParse({
    book_id: 1,
    loaned_to: 'Ana',
    due_date: '2026-11-30',
    user_id: 999,
    returned_at: '2020-01-01',
  });

  assert.equal(resultado.success, true);
  assert.equal(resultado.data.user_id, undefined);
  assert.equal(resultado.data.returned_at, undefined);
});

test('prestamoActualizar exige al menos un campo y no permite tocar returned_at', () => {
  assert.equal(prestamoActualizar.safeParse({}).success, false);
  assert.equal(prestamoActualizar.safeParse({ returned_at: '2026-11-30' }).success, false);
  assert.equal(
    prestamoActualizar.safeParse({ due_date: '2026-12-31' }).data.due_date.toISOString(),
    '2026-12-31T00:00:00.000Z'
  );
  assert.equal(prestamoActualizar.safeParse({ notes: 'x'.repeat(2001) }).success, false);
});

test('prestamoDevolucion acepta cuerpo vacío y fechas válidas', () => {
  assert.equal(prestamoDevolucion.safeParse({}).success, true);
  assert.equal(
    prestamoDevolucion.safeParse({ returned_at: '2026-01-20' }).data.returned_at.toISOString(),
    '2026-01-20T00:00:00.000Z'
  );
  assert.equal(prestamoDevolucion.safeParse({ returned_at: '2026-02-30' }).success, false);
});

test('consultaPrestamos valida estado, paginación y book_id', () => {
  const porDefecto = consultaPrestamos.parse({});
  assert.deepEqual(porDefecto, { page: 1, limit: 20 });

  assert.deepEqual(consultaPrestamos.parse({ state: 'overdue', page: '2', limit: '5', book_id: '9' }), {
    state: 'overdue',
    page: 2,
    limit: 5,
    book_id: 9,
  });
  assert.deepEqual(consultaPrestamos.parse({ state: '', book_id: '', page: '' }), {
    page: 1,
    limit: 20,
    state: undefined,
    book_id: undefined,
  });

  for (const query of [{ state: 'late' }, { page: 0 }, { limit: 101 }, { book_id: 0 }, { book_id: '-3' }]) {
    assert.equal(
      consultaPrestamos.safeParse(query).success,
      false,
      `debería rechazar ${JSON.stringify(query)}`
    );
  }
});
