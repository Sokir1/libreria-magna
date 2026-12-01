// ============================================================
// test/unit/controllers.test.js
// Pruebas unitarias de bookController y userController con los
// servicios sustituidos por mocks. No abren PostgreSQL ni la red.
//
// Cubren la traducción entre los servicios y las respuestas HTTP:
// alcance admin (`scope=all`/alias `all`), exportación JSON/CSV,
// importación transaccional, 404 de recursos ajenos, mapeo de
// errores 22001 a 400 y auditoría de cambios de rol y bajas.
// ============================================================
'use strict';

process.env.SESSION_SECRET = 'secreto-de-pruebas-unitarias-con-mas-de-32-caracteres';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const bookController = require('../../controllers/bookController');
const userController = require('../../controllers/userController');
const bookService = require('../../services/bookService');
const authService = require('../../services/authService');
const auditService = require('../../services/auditService');
const { esViolacionDeUnicidad } = require('../../controllers/helpers');

function crearRes() {
  const res = {
    statusCode: 200,
    cuerpo: undefined,
    cabeceras: {},
    headers: {},
    status(codigo) {
      res.statusCode = codigo;
      return res;
    },
    json(cuerpo) {
      res.cuerpo = cuerpo;
      return res;
    },
    send(cuerpo) {
      res.cuerpo = cuerpo;
      return res;
    },
    end() {
      res.terminado = true;
      return res;
    },
    set(nombre, valor) {
      res.headers[nombre] = valor;
      return res;
    },
    setHeader(nombre, valor) {
      res.cabeceras[nombre] = valor;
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

const USUARIO = { id: 7, role: 'user' };
const ADMIN = { id: 1, role: 'admin' };

test('esViolacionDeUnicidad solo reconoce el código PostgreSQL 23505', () => {
  assert.equal(esViolacionDeUnicidad({ code: '23505' }), true);
  assert.equal(esViolacionDeUnicidad({ code: '22001' }), false);
  assert.equal(esViolacionDeUnicidad(null), false);
});

// ------------------------------------------------------------
// bookController: listado, búsqueda y estadísticas
// ------------------------------------------------------------
test('getBooks usa el id de la sesión y respeta q sobre search', async (t) => {
  const llamada = t.mock.method(bookService, 'getBooks', async () => ({ rows: [], total: 0 }));
  const res = crearRes();

  await bookController.getBooks(
    crearReq({ query: { q: 'magna', search: 'ignorado', page: 1, limit: 5 }, user: USUARIO }),
    res
  );

  assert.deepEqual(llamada.mock.calls[0].arguments[0], {
    userId: USUARIO.id,
    page: 1,
    limit: 5,
    q: 'magna',
    status: undefined,
    sort: undefined,
    order: undefined,
  });
  assert.equal(res.cuerpo.meta.total, 0);
  assert.deepEqual(res.cuerpo.books, []);
});

test('getBooks permite scope=all solo a admin y marca el alias all como obsoleto', async (t) => {
  const llamada = t.mock.method(bookService, 'getBooks', async () => ({
    rows: [{ id: 1 }],
    total: 1,
  }));
  const res = crearRes();

  await bookController.getBooks(
    crearReq({ query: { scope: 'all', all: true, page: 2, limit: 10 }, user: ADMIN }),
    res
  );

  assert.equal(llamada.mock.calls[0].arguments[0].userId, null);
  assert.equal(res.headers.Deprecation, 'true');
  assert.match(res.headers.Warning, /scope=all/);
  assert.equal(res.cuerpo.meta.totalPages, 1);
  assert.deepEqual(res.cuerpo.books, [{ id: 1 }]);
});

test('getBooks ignora scope=all cuando la sesión no es admin', async (t) => {
  const llamada = t.mock.method(bookService, 'getBooks', async () => ({ rows: [], total: 0 }));

  await bookController.getBooks(crearReq({ query: { scope: 'all' }, user: USUARIO }), crearRes());

  assert.equal(llamada.mock.calls[0].arguments[0].userId, USUARIO.id);
});

test('searchBooks responde vacío sin texto y delega el alcance admin', async (t) => {
  const buscar = t.mock.method(bookService, 'searchBooks', async () => ({
    rows: [{ id: 2 }],
    total: 1,
  }));
  const resVacio = crearRes();

  await bookController.searchBooks(crearReq({ query: {}, user: USUARIO }), resVacio);

  assert.equal(buscar.mock.callCount(), 0);
  assert.equal(resVacio.cuerpo.meta.total, 0);
  assert.deepEqual(resVacio.cuerpo.data, []);

  const resAdmin = crearRes();
  await bookController.searchBooks(
    crearReq({ query: { search: 'magna', scope: 'all', page: 1, limit: 5 }, user: ADMIN }),
    resAdmin
  );

  assert.equal(buscar.mock.calls[0].arguments[0], null);
  assert.equal(buscar.mock.calls[0].arguments[1], 'magna');
  assert.deepEqual(resAdmin.cuerpo.data, [{ id: 2 }]);
});

test('getStats devuelve las estadísticas del usuario autenticado', async (t) => {
  t.mock.method(bookService, 'getStats', async (userId) => ({ total: 3, userId }));
  const res = crearRes();

  await bookController.getStats(crearReq({ user: USUARIO }), res);

  assert.deepEqual(res.cuerpo, { stats: { total: 3, userId: USUARIO.id } });
});

// ------------------------------------------------------------
// bookController: exportación e importación
// ------------------------------------------------------------
test('exportBooks entrega JSON por defecto y CSV cuando se pide', async (t) => {
  t.mock.method(bookService, 'getBooksForExport', async () => [{ id: 1, title: 'Magna' }]);
  t.mock.method(bookService, 'filasACSV', () => 'id,title\n1,Magna');

  const resJson = crearRes();
  await bookController.exportBooks(crearReq({ query: {}, user: USUARIO }), resJson);

  assert.equal(resJson.cabeceras['Content-Disposition'], 'attachment; filename="libros-magna.json"');
  assert.deepEqual(resJson.cuerpo, { books: [{ id: 1, title: 'Magna' }] });

  const resCsv = crearRes();
  await bookController.exportBooks(crearReq({ query: { format: 'csv' }, user: USUARIO }), resCsv);

  assert.equal(resCsv.cabeceras['Content-Type'], 'text/csv; charset=utf-8');
  assert.equal(resCsv.cabeceras['Content-Disposition'], 'attachment; filename="libros-magna.csv"');
  assert.equal(resCsv.cuerpo, 'id,title\n1,Magna');
});

test('importBooks responde 201 y traduce el error 22001 a 400', async (t) => {
  const importar = t.mock.method(bookService, 'importBooks', async () => ({
    importados: 2,
    rechazados: 0,
  }));
  const res = crearRes();

  await bookController.importBooks(crearReq({ body: [{ title: 'A' }], user: USUARIO }), res);

  assert.equal(res.statusCode, 201);
  assert.deepEqual(res.cuerpo, { importados: 2, rechazados: 0 });
  assert.equal(importar.mock.calls[0].arguments[0], USUARIO.id);

  importar.mock.mockImplementation(async () => {
    const error = new Error('valor demasiado largo');
    error.code = '22001';
    throw error;
  });

  const res400 = crearRes();
  await bookController.importBooks(crearReq({ body: [], user: USUARIO }), res400);

  assert.equal(res400.statusCode, 400);
  assert.equal(res400.cuerpo.error, 'Alguno de los datos supera el largo permitido');

  importar.mock.mockImplementation(async () => {
    throw new Error('fallo inesperado');
  });

  await assert.rejects(
    () => bookController.importBooks(crearReq({ body: [], user: USUARIO }), crearRes()),
    /fallo inesperado/
  );
});

// ------------------------------------------------------------
// bookController: CRUD por id
// ------------------------------------------------------------
test('getBookById distingue libro encontrado, ajeno y admin', async (t) => {
  const buscar = t.mock.method(bookService, 'getBookById', async () => ({ id: 3, title: 'Magna' }));

  const res = crearRes();
  await bookController.getBookById(crearReq({ params: { id: '3' }, user: USUARIO }), res);

  assert.deepEqual(res.cuerpo, { book: { id: 3, title: 'Magna' } });
  assert.deepEqual(buscar.mock.calls[0].arguments[1], { userId: USUARIO.id, isAdmin: false });

  buscar.mock.mockImplementation(async () => null);
  const res404 = crearRes();
  await bookController.getBookById(crearReq({ params: { id: '3' }, user: USUARIO }), res404);

  assert.equal(res404.statusCode, 404);
  assert.equal(res404.cuerpo.error, 'Libro no encontrado');

  buscar.mock.mockImplementation(async () => ({ id: 3 }));
  await bookController.getBookById(crearReq({ params: { id: '3' }, user: ADMIN }), crearRes());

  assert.equal(buscar.mock.calls[2].arguments[1].isAdmin, true);
});

test('createBook fija el dueño desde la sesión y responde 201', async (t) => {
  const crear = t.mock.method(bookService, 'createBook', async (datos) => ({ id: 9, ...datos }));

  const res = crearRes();
  await bookController.createBook(crearReq({ body: { title: 'Magna', userId: 999 }, user: USUARIO }), res);

  assert.equal(res.statusCode, 201);
  assert.equal(crear.mock.calls[0].arguments[0].userId, USUARIO.id);
  assert.equal(crear.mock.calls[0].arguments[0].title, 'Magna');
  assert.equal(res.cuerpo.book.id, 9);
  assert.equal(res.cuerpo.message, 'Libro agregado');

  crear.mock.mockImplementation(async () => {
    const error = new Error('truncado');
    error.code = '22001';
    throw error;
  });
  const res400 = crearRes();
  await bookController.createBook(crearReq({ body: {}, user: USUARIO }), res400);
  assert.equal(res400.statusCode, 400);

  crear.mock.mockImplementation(async () => {
    throw new Error('fallo inesperado');
  });
  await assert.rejects(
    () => bookController.createBook(crearReq({ body: {}, user: USUARIO }), crearRes()),
    /fallo inesperado/
  );
});

test('updateBook responde 200, 404 y 400 según el resultado del servicio', async (t) => {
  const actualizar = t.mock.method(bookService, 'updateBook', async (id, datos) => ({
    id: Number(id),
    ...datos.datos,
  }));

  const res = crearRes();
  await bookController.updateBook(
    crearReq({ params: { id: '4' }, body: { title: 'Nuevo' }, user: ADMIN }),
    res
  );

  assert.deepEqual(res.cuerpo, {
    message: 'Libro actualizado',
    book: { id: 4, title: 'Nuevo' },
  });
  assert.equal(actualizar.mock.calls[0].arguments[1].isAdmin, true);

  actualizar.mock.mockImplementation(async () => null);
  const res404 = crearRes();
  await bookController.updateBook(crearReq({ params: { id: '4' }, user: USUARIO }), res404);
  assert.equal(res404.statusCode, 404);

  actualizar.mock.mockImplementation(async () => {
    const error = new Error('truncado');
    error.code = '22001';
    throw error;
  });
  const res400 = crearRes();
  await bookController.updateBook(crearReq({ params: { id: '4' }, user: USUARIO }), res400);
  assert.equal(res400.statusCode, 400);

  actualizar.mock.mockImplementation(async () => {
    throw new Error('fallo inesperado');
  });
  await assert.rejects(
    () => bookController.updateBook(crearReq({ params: { id: '4' }, user: USUARIO }), crearRes()),
    /fallo inesperado/
  );
});

test('updateBook traduce las restricciones CHECK de progreso a 400', async (t) => {
  const actualizar = t.mock.method(bookService, 'updateBook', async () => {
    const error = new Error(
      'new row for relation "books" violates check constraint "books_pages_progress_check"'
    );
    error.code = '23514';
    error.constraint = 'books_pages_progress_check';
    throw error;
  });

  const res = crearRes();
  await bookController.updateBook(
    crearReq({ params: { id: '4' }, body: { pages_read: 500 }, user: USUARIO }),
    res
  );

  assert.equal(res.statusCode, 400);
  assert.equal(res.cuerpo.error, 'Las páginas leídas no pueden superar las páginas totales');
  assert.equal(actualizar.mock.callCount(), 1);

  // Sin `constraint` (algunos drivers), el nombre en el mensaje alcanza.
  actualizar.mock.mockImplementation(async () => {
    const error = new Error('violates check constraint "books_reading_dates_check"');
    error.code = '23514';
    throw error;
  });

  const resFechas = crearRes();
  await bookController.updateBook(
    crearReq({ params: { id: '4' }, body: { finished_at: '2026-02-01' }, user: USUARIO }),
    resFechas
  );

  assert.equal(resFechas.statusCode, 400);
  assert.match(resFechas.cuerpo.error, /fecha de fin/i);

  // Otras violaciones CHECK siguen siendo errores inesperados (500).
  actualizar.mock.mockImplementation(async () => {
    const error = new Error('check desconocido');
    error.code = '23514';
    throw error;
  });

  await assert.rejects(
    () => bookController.updateBook(crearReq({ params: { id: '4' }, user: USUARIO }), crearRes()),
    /check desconocido/
  );
});

test('deleteBook responde 204 al eliminar y 404 cuando no existe', async (t) => {
  const eliminar = t.mock.method(bookService, 'deleteBook', async () => ({ id: 5 }));

  const res = crearRes();
  await bookController.deleteBook(crearReq({ params: { id: '5' }, user: USUARIO }), res);

  assert.equal(res.statusCode, 204);
  assert.equal(res.terminado, true);
  assert.deepEqual(eliminar.mock.calls[0].arguments[1], { userId: USUARIO.id, isAdmin: false });

  eliminar.mock.mockImplementation(async () => null);
  const res404 = crearRes();
  await bookController.deleteBook(crearReq({ params: { id: '5' }, user: ADMIN }), res404);
  assert.equal(res404.statusCode, 404);
  assert.equal(eliminar.mock.calls[1].arguments[1].isAdmin, true);
});

// ------------------------------------------------------------
// userController: panel de administración
// ------------------------------------------------------------
test('getUsers devuelve la página de usuarios con metadatos', async (t) => {
  const listar = t.mock.method(authService, 'getUsers', async () => ({
    rows: [{ id: 7, role: 'user' }],
    total: 1,
  }));
  const res = crearRes();

  await userController.getUsers(
    crearReq({ query: { page: 1, limit: 20, q: 'lectora', role: 'user' }, user: ADMIN }),
    res
  );

  assert.deepEqual(listar.mock.calls[0].arguments[0], {
    page: 1,
    limit: 20,
    q: 'lectora',
    role: 'user',
  });
  assert.deepEqual(res.cuerpo.data, [{ id: 7, role: 'user' }]);
  assert.equal(res.cuerpo.meta.total, 1);
});

test('updateRole audita el rol anterior y traduce guard, 400 y 404', async (t) => {
  const buscar = t.mock.method(authService, 'findUserById', async () => ({ id: 8, role: 'user' }));
  const guardar = t.mock.method(authService, 'cambiarRolConGuarda', async () => ({
    guardado: true,
    usuario: { id: 8, role: 'admin' },
  }));
  const auditar = t.mock.method(auditService, 'registrar', async () => true);

  const res = crearRes();
  await userController.updateRole(
    crearReq({ params: { id: '8' }, body: { role: 'admin' }, user: ADMIN }),
    res
  );

  assert.equal(res.cuerpo.message, 'Rol actualizado');
  assert.equal(auditar.mock.calls[0].arguments[0].metadata.previous_role, 'user');
  assert.equal(auditar.mock.calls[0].arguments[0].metadata.role, 'admin');
  assert.equal(auditar.mock.calls[0].arguments[0].actorUserId, ADMIN.id);
  assert.deepEqual(guardar.mock.calls[0].arguments, [8, 'admin']);

  // No puede cambiarse el rol a sí mismo.
  const resPropio = crearRes();
  await userController.updateRole(
    crearReq({ params: { id: String(ADMIN.id) }, body: { role: 'user' }, user: ADMIN }),
    resPropio
  );

  assert.equal(resPropio.statusCode, 400);
  assert.equal(guardar.mock.callCount(), 1, 'el auto-cambio no llega al servicio');

  // El guard atómico rechaza la baja del último admin.
  guardar.mock.mockImplementation(async () => ({ guardado: false, usuario: null }));
  const res409 = crearRes();
  await userController.updateRole(
    crearReq({ params: { id: '8' }, body: { role: 'user' }, user: ADMIN }),
    res409
  );

  assert.equal(res409.statusCode, 409);
  assert.equal(res409.cuerpo.error, 'No puedes quitar el último administrador.');
  assert.equal(auditar.mock.callCount(), 1, 'no audita un cambio que no ocurrió');

  // Sin fila y sin guarda: 404.
  buscar.mock.mockImplementation(async () => null);
  guardar.mock.mockImplementation(async () => ({ guardado: true, usuario: null }));
  const res404 = crearRes();
  await userController.updateRole(
    crearReq({ params: { id: '99' }, body: { role: 'admin' }, user: ADMIN }),
    res404
  );

  assert.equal(res404.statusCode, 404);
  assert.equal(res404.cuerpo.error, 'Usuario no encontrado');
});

test('deleteUser impide el autoborrado, protege al último admin, revoca sesiones y audita la baja', async (t) => {
  const coverService = require('../../services/coverService');
  const auditar = t.mock.method(auditService, 'registrar', async () => true);
  const eliminar = t.mock.method(authService, 'eliminarUsuarioConGuarda', async () => ({
    eliminado: true,
    ultimoAdmin: false,
    usuario: { id: 10 },
  }));
  const revocar = t.mock.method(authService, 'revokeSessions', async () => {});
  const limpiarPortadas = t.mock.method(coverService, 'eliminarPortadasDeUsuario', async () => {});

  const resPropio = crearRes();
  await userController.deleteUser(crearReq({ params: { id: String(ADMIN.id) }, user: ADMIN }), resPropio);

  assert.equal(resPropio.statusCode, 400);
  assert.equal(eliminar.mock.callCount(), 0);

  eliminar.mock.mockImplementation(async () => ({ eliminado: false, ultimoAdmin: true, usuario: null }));
  const res409 = crearRes();
  await userController.deleteUser(crearReq({ params: { id: '2' }, user: ADMIN }), res409);
  assert.equal(res409.statusCode, 409);
  assert.equal(revocar.mock.callCount(), 0);

  eliminar.mock.mockImplementation(async () => ({ eliminado: false, ultimoAdmin: false, usuario: null }));
  const res404 = crearRes();
  await userController.deleteUser(crearReq({ params: { id: '99' }, user: ADMIN }), res404);
  assert.equal(res404.statusCode, 404);

  eliminar.mock.mockImplementation(async () => ({
    eliminado: true,
    ultimoAdmin: false,
    usuario: { id: 10 },
  }));
  const resOk = crearRes();
  await userController.deleteUser(crearReq({ params: { id: '10' }, user: ADMIN }), resOk);

  assert.deepEqual(resOk.cuerpo, { message: 'Usuario eliminado' });
  assert.equal(revocar.mock.callCount(), 1);
  assert.equal(revocar.mock.calls[0].arguments[0], 10);
  assert.equal(limpiarPortadas.mock.callCount(), 1);
  assert.equal(limpiarPortadas.mock.calls[0].arguments[0], 10);
  assert.equal(auditar.mock.calls[0].arguments[0].targetId, 10);
  assert.equal(auditar.mock.calls[0].arguments[0].accion, auditService.ACCIONES.USER_DELETED);
});
