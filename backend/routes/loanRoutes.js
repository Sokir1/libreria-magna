// ============================================================
// routes/loanRoutes.js
// Rutas de préstamos (protegidas por sesión y validadas con zod).
// La devolución va antes de /:id por claridad; Express no confunde
// /:id/return con /:id porque tiene un segmento más.
// ============================================================
const express = require('express');
const loanController = require('../controllers/loanController');
const { asyncHandler } = require('../controllers/helpers');
const { requireAuth } = require('../middleware/auth');
const { validate, validateBody, validateQuery } = require('../middleware/validate');
const {
  consultaPrestamos,
  prestamoCrear,
  prestamoActualizar,
  prestamoDevolucion,
  idParams,
} = require('../schemas');

const router = express.Router();

router.get('/', requireAuth, validateQuery(consultaPrestamos), asyncHandler(loanController.getLoans));
router.post('/', requireAuth, validateBody(prestamoCrear), asyncHandler(loanController.createLoan));
router.put(
  '/:id/return',
  requireAuth,
  validate({ params: idParams, body: prestamoDevolucion }),
  asyncHandler(loanController.returnLoan)
);
router.put(
  '/:id',
  requireAuth,
  validate({ params: idParams, body: prestamoActualizar }),
  asyncHandler(loanController.updateLoan)
);

module.exports = router;
