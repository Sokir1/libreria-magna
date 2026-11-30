// ============================================================
// controllers/wishlistController.js
// CRUD de la lista de deseos. La propiedad se comprueba en el
// servicio y un ítem ajeno responde 404 (no se filtra si existe).
// ============================================================
const wishlistService = require('../services/wishlistService');
const { responderError, responderLista, esDatoDemasiadoLargo } = require('./helpers');

const MENSAJE_AGREGADO = 'Ítem agregado a la lista de deseos';
const MENSAJE_ACTUALIZADO = 'Ítem actualizado';
const MENSAJE_NO_ENCONTRADO = 'Ítem de la lista de deseos no encontrado';
const MENSAJE_LIBRO_INVALIDO = 'El libro asociado no existe o no es tuyo';

/** Traduce los errores conocidos del servicio a respuestas 400. */
function responderErrorDeWishlist(req, res, error) {
  if (error && error.code === 'WISHLIST_BOOK_INVALID') {
    return responderError(req, res, 400, MENSAJE_LIBRO_INVALIDO);
  }
  if (esDatoDemasiadoLargo(error)) {
    return responderError(req, res, 400, 'Alguno de los datos supera el largo permitido');
  }
  return null;
}

// GET /api/wishlist?page=&limit=&q=&bought=&sort=&order=
async function getWishlist(req, res) {
  const { page, limit, q, bought, sort, order } = req.query;

  const { rows, total } = await wishlistService.getWishlist({
    userId: req.session.user.id,
    page,
    limit,
    q,
    bought,
    sort,
    order,
  });

  return responderLista(res, { filas: rows, total, page, limit });
}

// POST /api/wishlist
async function createItem(req, res) {
  let item;
  try {
    item = await wishlistService.createWishlistItem({
      ...req.body,
      userId: req.session.user.id, // siempre de la sesión, nunca del body
    });
  } catch (error) {
    const respuesta = responderErrorDeWishlist(req, res, error);
    if (respuesta) return respuesta;
    throw error;
  }

  return res.status(201).json({ message: MENSAJE_AGREGADO, item });
}

// PUT /api/wishlist/:id
async function updateItem(req, res) {
  let item;
  try {
    item = await wishlistService.updateWishlistItem(req.params.id, {
      userId: req.session.user.id,
      datos: req.body,
    });
  } catch (error) {
    const respuesta = responderErrorDeWishlist(req, res, error);
    if (respuesta) return respuesta;
    throw error;
  }

  if (!item) return responderError(req, res, 404, MENSAJE_NO_ENCONTRADO);
  return res.json({ message: MENSAJE_ACTUALIZADO, item });
}

// DELETE /api/wishlist/:id
async function deleteItem(req, res) {
  const eliminado = await wishlistService.deleteWishlistItem(req.params.id, {
    userId: req.session.user.id,
  });

  if (!eliminado) return responderError(req, res, 404, MENSAJE_NO_ENCONTRADO);
  // 204 sin cuerpo: el cliente (frontend/js/api.js) ya trata 204 como éxito vacío.
  return res.status(204).end();
}

module.exports = {
  getWishlist,
  createItem,
  updateItem,
  deleteItem,
  MENSAJE_AGREGADO,
  MENSAJE_ACTUALIZADO,
  MENSAJE_NO_ENCONTRADO,
};
