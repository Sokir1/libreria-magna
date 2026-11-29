// ============================================================
// routes/bookRoutes.js
// Rutas CRUD de libros (protegidas por autenticación y validadas)
// ============================================================
const express = require('express');
const bookController = require('../controllers/bookController');
const { asyncHandler } = require('../controllers/helpers');
const { requireAuth } = require('../middleware/auth');
const { validate, validateBody, validateParams, validateQuery } = require('../middleware/validate');
const {
  consultaListado,
  consultaBusqueda,
  consultaExportacion,
  importacionLibros,
  libroCrear,
  libroActualizar,
  idParams,
} = require('../schemas');

const router = express.Router();

router.get('/', requireAuth, validateQuery(consultaListado), asyncHandler(bookController.getBooks));
router.get('/search', requireAuth, validateQuery(consultaBusqueda), asyncHandler(bookController.searchBooks));
router.get('/stats', requireAuth, asyncHandler(bookController.getStats));
// Las rutas fijas van antes de /:id para que "export" e "import" no se
// interpreten como identificadores numéricos.
router.get(
  '/export',
  requireAuth,
  validateQuery(consultaExportacion),
  asyncHandler(bookController.exportBooks)
);
router.get('/:id', requireAuth, validateParams(idParams), asyncHandler(bookController.getBookById));
router.post('/', requireAuth, validateBody(libroCrear), asyncHandler(bookController.createBook));
router.post(
  '/import',
  requireAuth,
  validateBody(importacionLibros),
  asyncHandler(bookController.importBooks)
);
router.put(
  '/:id',
  requireAuth,
  validate({ params: idParams, body: libroActualizar }),
  asyncHandler(bookController.updateBook)
);
router.delete('/:id', requireAuth, validateParams(idParams), asyncHandler(bookController.deleteBook));

module.exports = router;
