// ============================================================
// controllers/helpers.js
// Utilidades compartidas por los controladores: wrapper de async
// handlers, respuestas de error homogéneas y paginación.
// ============================================================

/** Envuelve un handler async para que cualquier rechazo llegue a next(). */
function asyncHandler(handler) {
  return function manejar(req, res, next) {
    // Promise.resolve().then también captura throws síncronos del handler.
    Promise.resolve()
      .then(() => handler(req, res, next))
      .catch(next);
  };
}

/** Forma común de error: { error, detalles?, requestId? }. */
function responderError(req, res, status, mensaje, detalles) {
  const cuerpo = { error: mensaje };
  if (Array.isArray(detalles) && detalles.length > 0) cuerpo.detalles = detalles;
  const requestId = req.id || req.requestId;
  if (requestId) cuerpo.requestId = requestId;
  return res.status(status).json(cuerpo);
}

function metaPaginacion({ page, limit, total }) {
  return {
    page,
    limit,
    total,
    totalPages: limit > 0 ? Math.ceil(total / limit) : 0,
  };
}

/**
 * Responde { data, meta } y, opcionalmente, un alias heredado para que
 * las páginas antiguas sigan funcionando durante la transición.
 */
function responderLista(res, { filas, total, page, limit, alias }) {
  const cuerpo = { data: filas, meta: metaPaginacion({ page, limit, total }) };
  if (alias) cuerpo[alias] = filas;
  return res.json(cuerpo);
}

function esViolacionDeUnicidad(error) {
  return Boolean(error && error.code === '23505');
}

// 22001: string_data_right_truncation. Ocurre si un valor válido para
// el esquema supera el ancho de la columna mientras la migración
// pendiente no se aplica; se responde 400 en lugar de 500.
function esDatoDemasiadoLargo(error) {
  return Boolean(error && error.code === '22001');
}

module.exports = {
  asyncHandler,
  responderError,
  metaPaginacion,
  responderLista,
  esViolacionDeUnicidad,
  esDatoDemasiadoLargo,
};
