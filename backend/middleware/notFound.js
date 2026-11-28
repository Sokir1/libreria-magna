// ============================================================
// middleware/notFound.js
// Respuesta 404 uniforme en JSON, con el requestId para poder
// correlacionar con los logs.
// ============================================================
function notFound(req, res) {
  res.status(404).json({
    error: 'Recurso no encontrado',
    requestId: req.id || null,
  });
}

module.exports = { notFound };
