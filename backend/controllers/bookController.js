// ============================================================
// controllers/bookController.js
// CRUD de libros. La propiedad se comprueba en el servicio y un
// recurso ajeno responde 404 (no se filtra si existe).
// ============================================================
const bookService = require('../services/bookService');
const { responderError, responderLista, esDatoDemasiadoLargo } = require('./helpers');

// GET /api/books?page=&limit=&search=&status=&sort=&order=&scope=
async function getBooks(req, res) {
  const { page, limit, q, search, status, sort, order, all, scope } = req.query;
  const user = req.session.user;

  // `q` es el nombre histórico y `search` el que usa el panel. Si llegan
  // ambos, gana `q` para no cambiar el contrato anterior.
  const texto = q ?? search;
  const todos = user.role === 'admin' && (scope === 'all' || all === true);

  if (all === true) {
    // Se mantiene el alias durante una transición, pero ya no devuelve la
    // lista completa: solo cambia el alcance y respeta page/limit.
    res.set('Deprecation', 'true');
    res.set('Warning', '299 - "all está en desuso; usá scope=all con page y limit"');
  }

  const { rows, total } = await bookService.getBooks({
    userId: todos ? null : user.id,
    page,
    limit,
    q: texto,
    status,
    sort,
    order,
  });

  return responderLista(res, {
    filas: rows,
    total,
    page,
    limit,
    alias: 'books',
  });
}

// GET /api/books/search?q=texto (o search=texto)
async function searchBooks(req, res) {
  const { page, limit, q, search, status, sort, order, scope } = req.query;
  const user = req.session.user;
  const texto = q ?? search;

  if (!texto) {
    return responderLista(res, { filas: [], total: 0, page, limit, alias: 'books' });
  }

  const todos = user.role === 'admin' && scope === 'all';
  const { rows, total } = await bookService.searchBooks(todos ? null : user.id, texto, {
    page,
    limit,
    status,
    sort,
    order,
  });

  return responderLista(res, { filas: rows, total, page, limit, alias: 'books' });
}

// GET /api/books/stats
async function getStats(req, res) {
  const stats = await bookService.getStats(req.session.user.id);
  return res.json({ stats });
}

// GET /api/books/export?format=json|csv
async function exportBooks(req, res) {
  const formato = req.query.format || 'json';
  const libros = await bookService.getBooksForExport(req.session.user.id);

  if (formato === 'csv') {
    // El BOM no se agrega a propósito: los clientes y las pruebas firman
    // el contenido desde la primera columna. El charset viaja en la cabecera.
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="libros-magna.csv"');
    return res.send(bookService.filasACSV(libros));
  }

  res.setHeader('Content-Disposition', 'attachment; filename="libros-magna.json"');
  return res.json({ books: libros });
}

// POST /api/books/import
async function importBooks(req, res) {
  let resultado;
  try {
    resultado = await bookService.importBooks(req.session.user.id, req.body);
  } catch (error) {
    if (esDatoDemasiadoLargo(error)) {
      return responderError(req, res, 400, 'Alguno de los datos supera el largo permitido');
    }
    throw error;
  }

  return res.status(201).json(resultado);
}

// GET /api/books/:id
async function getBookById(req, res) {
  const user = req.session.user;
  const book = await bookService.getBookById(req.params.id, {
    userId: user.id,
    isAdmin: user.role === 'admin',
  });

  if (!book) return responderError(req, res, 404, 'Libro no encontrado');
  return res.json({ book });
}

// POST /api/books
async function createBook(req, res) {
  let book;
  try {
    book = await bookService.createBook({
      ...req.body,
      userId: req.session.user.id, // siempre de la sesión, nunca del body
    });
  } catch (error) {
    if (esDatoDemasiadoLargo(error)) {
      return responderError(req, res, 400, 'Alguno de los datos supera el largo permitido');
    }
    throw error;
  }

  return res.status(201).json({ message: 'Libro agregado', book });
}

// PUT /api/books/:id
async function updateBook(req, res) {
  const user = req.session.user;
  let book;
  try {
    book = await bookService.updateBook(req.params.id, {
      userId: user.id,
      isAdmin: user.role === 'admin',
      datos: req.body,
    });
  } catch (error) {
    if (esDatoDemasiadoLargo(error)) {
      return responderError(req, res, 400, 'Alguno de los datos supera el largo permitido');
    }
    throw error;
  }

  if (!book) return responderError(req, res, 404, 'Libro no encontrado');
  return res.json({ message: 'Libro actualizado', book });
}

// DELETE /api/books/:id
async function deleteBook(req, res) {
  const user = req.session.user;
  const eliminado = await bookService.deleteBook(req.params.id, {
    userId: user.id,
    isAdmin: user.role === 'admin',
  });

  if (!eliminado) return responderError(req, res, 404, 'Libro no encontrado');
  // 204 sin cuerpo: el cliente (frontend/js/api.js) ya trata 204 como exito vacio.
  return res.status(204).end();
}

module.exports = {
  getBooks,
  searchBooks,
  getStats,
  exportBooks,
  importBooks,
  getBookById,
  createBook,
  updateBook,
  deleteBook,
};
