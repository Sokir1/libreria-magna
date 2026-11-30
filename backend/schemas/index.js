// ============================================================
// schemas/index.js
// Punto único de importación de los esquemas de validación.
// ============================================================
module.exports = {
  ...require('./comunes'),
  ...require('./auth'),
  ...require('./books'),
  ...require('./loans'),
  ...require('./wishlist'),
  ...require('./users'),
};
