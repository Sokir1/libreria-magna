// ============================================================
// routes/wishlistRoutes.js
// Rutas CRUD de la lista de deseos (protegidas por sesión y validadas).
// ============================================================
const express = require('express');
const wishlistController = require('../controllers/wishlistController');
const { asyncHandler } = require('../controllers/helpers');
const { requireAuth } = require('../middleware/auth');
const { validate, validateBody, validateParams, validateQuery } = require('../middleware/validate');
const { consultaWishlist, wishlistItemCrear, wishlistItemActualizar, idParams } = require('../schemas');

const router = express.Router();

router.get('/', requireAuth, validateQuery(consultaWishlist), asyncHandler(wishlistController.getWishlist));
router.post('/', requireAuth, validateBody(wishlistItemCrear), asyncHandler(wishlistController.createItem));
router.put(
  '/:id',
  requireAuth,
  validate({ params: idParams, body: wishlistItemActualizar }),
  asyncHandler(wishlistController.updateItem)
);
router.delete('/:id', requireAuth, validateParams(idParams), asyncHandler(wishlistController.deleteItem));

module.exports = router;
