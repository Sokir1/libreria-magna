// ============================================================
// controllers/bookController.js
// CRUD de libros. La propiedad se comprueba en el servicio y un
// recurso ajeno responde 404 (no se filtra si existe).
// ============================================================
const bookService = require('../services/bookService');
const {
  responderError,
  responderLista,
  esDatoDemasiadoLargo,
} = require('./helpers');

// GET /api/books?page=&limit=&q=&status=&sort=&order=
async function getBooks(req, res) {
  const { page, limit, q, status, sort, order, all } = req.query;
  const user = req.session.user;
  const todos = all === true && user.role === 'admin';

  const { rows, total } = await bookService.getBooks({
    userId: todos ? null : user.id,
    page,
    limit: todos ? null : limit,
    q,
    status,
    sort,
    order,
  });

  return responderLista(res, {
    filas: rows,
    total,
    page: todos ? 1 : page,
    limit: todos ? total : limit,
    alias: 'books',
  });
}

// GET /api/books/search?q=texto
async function searchBooks(req, res) {
  const { page, limit, q, status, sort, order } = req.query;

  if (!q) {
    return responderLista(res, { filas: [], total: 0, page, limit, alias: 'books' });
  }

  const { rows, total } = await bookService.searchBooks(req.session.user.id, q, {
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
  getBookById,
  createBook,
  updateBook,
  deleteBook,
};
