// ============================================================
// routes/docsRoutes.js
// Documentación de la API: Swagger UI en /api/docs y la
// especificación cruda en /api/docs.json.
//
// La especificación es la única fuente de verdad y vive en
// docs/openapi.yaml. Se lee una sola vez al arrancar para detectar
// temprano un YAML inválido.
// ============================================================
const fs = require('fs');
const path = require('path');
const express = require('express');
const swaggerUi = require('swagger-ui-express');
const YAML = require('yaml');

const RUTA_ESPECIFICACION = path.join(__dirname, '..', '..', 'docs', 'openapi.yaml');

function cargarEspecificacion() {
  let especificacion;
  try {
    especificacion = YAML.parse(fs.readFileSync(RUTA_ESPECIFICACION, 'utf8'));
  } catch (error) {
    throw new Error(
      `No se pudo cargar la especificación OpenAPI desde ${RUTA_ESPECIFICACION}: ${error.message}`
    );
  }

  if (
    !especificacion ||
    typeof especificacion !== 'object' ||
    !String(especificacion.openapi || '').startsWith('3.1')
  ) {
    throw new Error(`La especificación OpenAPI de ${RUTA_ESPECIFICACION} no es un documento 3.1 válido.`);
  }

  return especificacion;
}

const especificacion = cargarEspecificacion();
const especificacionJson = JSON.stringify(especificacion);

// Se serializa en el navegador junto al resto de swaggerOptions; no puede
// referenciar variables del servidor. Para cada operación mutante pide un
// token a /api/csrf-token y lo repite en x-csrf-token, igual que el
// frontend. Si la petición de token falla, la operación sigue sin cabecera
// y el servidor responderá 403 con un mensaje claro.
function interceptorCsrf(request) {
  const metodo = String(request.method || 'GET').toUpperCase();
  if (metodo === 'GET' || metodo === 'HEAD' || metodo === 'OPTIONS') {
    return request;
  }

  return fetch('/api/csrf-token', { credentials: 'include' })
    .then((respuesta) => (respuesta.ok ? respuesta.json() : null))
    .then((datos) => {
      if (datos && typeof datos.csrfToken === 'string') {
        request.headers = request.headers || {};
        request.headers['x-csrf-token'] = datos.csrfToken;
      }
      return request;
    })
    .catch(() => request);
}

const opcionesSwagger = {
  customSiteTitle: 'Librería Magna · API',
  swaggerOptions: {
    persistAuthorization: true,
    displayRequestDuration: true,
    tryItOutEnabled: true,
    docExpansion: 'list',
    filter: true,
    withCredentials: true,
    requestInterceptor: interceptorCsrf,
  },
};

const router = express.Router();

// Swagger UI se sirve desde el mismo origen, pero su HTML de arranque
// usa un script y estilos en línea. El resto de la aplicación mantiene
// la CSP estricta de middleware/security.js; esta política solo se
// aplica bajo /api/docs y /api/docs.json.
const CSP_DOCUMENTACION = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "script-src-attr 'none'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "manifest-src 'self'",
].join('; ');

// Solo afecta a la documentación: no cambia cabeceras de las rutas de la API.
function cabecerasDocumentacion(_req, res, next) {
  res.set('Content-Security-Policy', CSP_DOCUMENTACION);
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Cache-Control', 'no-store');
  next();
}

router.get('/docs.json', cabecerasDocumentacion, (_req, res) => {
  res.type('application/json').send(especificacionJson);
});

router.use(
  '/docs',
  cabecerasDocumentacion,
  swaggerUi.serve,
  swaggerUi.setup(especificacion, opcionesSwagger)
);

module.exports = router;
