// ============================================================
// controllers/loanController.js
// Préstamos de libros. La propiedad se comprueba en el servicio y
// un préstamo ajeno responde 404 (no se filtra si existe).
// ============================================================
const loanService = require('../services/loanService');
const { responderError, responderLista, esDatoDemasiadoLargo } = require('./helpers');

const MENSAJE_CREADO = 'Préstamo registrado';
const MENSAJE_ACTUALIZADO = 'Préstamo actualizado';
const MENSAJE_DEVUELTO = 'Préstamo devuelto';
const MENSAJE_NO_ENCONTRADO = 'Préstamo no encontrado';
const MENSAJE_LIBRO_NO_ENCONTRADO = 'Libro no encontrado';
const MENSAJE_YA_DEVUELTO = 'El préstamo ya fue devuelto';

/** Traduce los errores conocidos del servicio a respuestas HTTP. */
function responderErrorConocido(req, res, error) {
  if (error && error.code === 'LOAN_ALREADY_RETURNED') {
    return responderError(req, res, 409, MENSAJE_YA_DEVUELTO);
  }
  if (esDatoDemasiadoLargo(error)) {
    return responderError(req, res, 400, 'Alguno de los datos supera el largo permitido');
  }
  return null;
}

// GET /api/loans?page=&limit=&state=&book_id=
async function getLoans(req, res) {
  const { page, limit, state, book_id: bookId } = req.query;

  const { rows, total } = await loanService.getLoans({
    userId: req.session.user.id,
    page,
    limit,
    state,
    book_id: bookId,
  });

  // Contrato {data, meta}: sin alias heredados.
  return responderLista(res, { filas: rows, total, page, limit });
}

// POST /api/loans
async function createLoan(req, res) {
  let loan;
  try {
    loan = await loanService.createLoan({
      ...req.body,
      userId: req.session.user.id, // siempre de la sesión, nunca del body
    });
  } catch (error) {
    const respuesta = responderErrorConocido(req, res, error);
    if (respuesta) return respuesta;
    throw error;
  }

  // El INSERT ... SELECT no insertó: el libro no existe o es de otra
  // persona. Mismo 404 para no revelar cuál de las dos cosas es.
  if (!loan) return responderError(req, res, 404, MENSAJE_LIBRO_NO_ENCONTRADO);
  return res.status(201).json({ message: MENSAJE_CREADO, loan });
}

// PUT /api/loans/:id
async function updateLoan(req, res) {
  let loan;
  try {
    loan = await loanService.updateLoan(req.params.id, {
      userId: req.session.user.id,
      datos: req.body,
    });
  } catch (error) {
    const respuesta = responderErrorConocido(req, res, error);
    if (respuesta) return respuesta;
    throw error;
  }

  if (!loan) return responderError(req, res, 404, MENSAJE_NO_ENCONTRADO);
  return res.json({ message: MENSAJE_ACTUALIZADO, loan });
}

// PUT /api/loans/:id/return
async function returnLoan(req, res) {
  let loan;
  try {
    loan = await loanService.returnLoan(req.params.id, {
      userId: req.session.user.id,
      returned_at: req.body?.returned_at,
    });
  } catch (error) {
    const respuesta = responderErrorConocido(req, res, error);
    if (respuesta) return respuesta;
    throw error;
  }

  if (!loan) return responderError(req, res, 404, MENSAJE_NO_ENCONTRADO);
  return res.json({ message: MENSAJE_DEVUELTO, loan });
}

module.exports = {
  getLoans,
  createLoan,
  updateLoan,
  returnLoan,
  MENSAJE_CREADO,
  MENSAJE_ACTUALIZADO,
  MENSAJE_DEVUELTO,
  MENSAJE_NO_ENCONTRADO,
  MENSAJE_LIBRO_NO_ENCONTRADO,
  MENSAJE_YA_DEVUELTO,
};
