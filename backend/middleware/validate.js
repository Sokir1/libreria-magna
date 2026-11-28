// ============================================================
// middleware/validate.js
// Valida params/query/body con esquemas zod y reemplaza cada
// propiedad por el resultado parseado (con coerción de tipos).
// ============================================================
const { ZodError } = require('zod');

function detalleDeIssue(issue) {
  return {
    campo: issue.path.length > 0 ? issue.path.join('.') : 'cuerpo',
    mensaje: issue.message,
  };
}

function respuestaDeValidacion(req, error) {
  const cuerpo = {
    error: 'Datos inválidos',
    detalles: error.issues.map(detalleDeIssue),
  };
  const requestId = req.id || req.requestId;
  if (requestId) cuerpo.requestId = requestId;
  return cuerpo;
}

// Express 4 define req.query como getter del prototipo; para poder
// reemplazarlo por el valor parseado hay que crear una propiedad propia.
function reemplazar(req, campo, valor) {
  Object.defineProperty(req, campo, {
    value: valor,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

/**
 * Crea un middleware que valida las partes indicadas.
 * Solo se validan las claves presentes: validate({ query }) no toca el body.
 */
function validate({ params, query, body } = {}) {
  return function validar(req, res, next) {
    try {
      if (params) reemplazar(req, 'params', params.parse(req.params));
      if (query) reemplazar(req, 'query', query.parse(req.query));
      if (body) reemplazar(req, 'body', body.parse(req.body ?? {}));
      return next();
    } catch (error) {
      if (error instanceof ZodError) {
        return res.status(400).json(respuestaDeValidacion(req, error));
      }
      return next(error);
    }
  };
}

const validateQuery = (schema) => validate({ query: schema });
const validateParams = (schema) => validate({ params: schema });
const validateBody = (schema) => validate({ body: schema });

module.exports = { validate, validateQuery, validateParams, validateBody };
