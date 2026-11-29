// ============================================================
// test/unit/openapiContract.test.js
// Contrato entre docs/openapi.yaml y las rutas montadas en Express.
//
// No levanta el servidor: recorre el router de la aplicación y compara
// método + ruta con las operaciones documentadas. Falla si una ruta
// documentada no existe o si una ruta de la API quedó sin documentar.
//
// Excepciones explícitas:
//   - GET /api/docs lo sirve Swagger UI como middleware, no como route.
//   - GET /api/ready y GET /api/metrics son endpoints operativos nuevos
//     que se documentarán en openapi.yaml durante la fusión de la ola 2.
// ============================================================
'use strict';

// config/env.js exige SESSION_SECRET al importarse.
process.env.SESSION_SECRET = 'secreto-de-pruebas-contrato-openapi-mas-de-32';

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const YAML = require('yaml');

const app = require('../../app');

const RUTA_ESPECIFICACION = path.join(__dirname, '..', '..', '..', 'docs', 'openapi.yaml');
const METODOS_HTTP = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace']);

// Swagger UI se monta con app.use(): no aparece como capa con `route`.
const RUTAS_SERVIDAS_POR_MIDDLEWARE = new Set(['GET /api/docs']);

// Endpoints operativos de esta ola todavía ausentes de openapi.yaml.
const RUTAS_PENDIENTES_DE_OPENAPI = new Set(['GET /api/ready', 'GET /api/metrics']);

// Sufijo que Express agrega a la expresión regular de un router montado:
//   ^\/api\/auth\/?(?=\/|$)
const SUFIJO_MONTAJE = '\\/?(?=\\/|$)';

function desescaparRuta(ruta) {
  return ruta.replace(/\\(.)/g, '$1');
}

function prefijoDeCapa(capa) {
  const fuente = capa.regexp && capa.regexp.source;
  if (!fuente) return null;

  const sinInicio = fuente.startsWith('^') ? fuente.slice(1) : fuente;
  if (!sinInicio.endsWith(SUFIJO_MONTAJE)) return null;

  return desescaparRuta(sinInicio.slice(0, -SUFIJO_MONTAJE.length));
}

function combinarRutas(prefijo, ruta) {
  let completa = `${prefijo || ''}${ruta || ''}`;
  if (!completa.startsWith('/')) completa = `/${completa}`;
  completa = completa.replace(/\/{2,}/g, '/');
  if (completa.length > 1 && completa.endsWith('/')) completa = completa.slice(0, -1);

  // Express usa `:id`; OpenAPI, `{id}`.
  return completa.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

function recolectarRutas(pila, prefijo, destino, profundidad = 0) {
  if (!Array.isArray(pila) || profundidad > 6) return;

  for (const capa of pila) {
    if (capa.route) {
      const rutas = Array.isArray(capa.route.path) ? capa.route.path : [capa.route.path];

      for (const metodo of Object.keys(capa.route.methods)) {
        if (metodo === '_all') continue;
        for (const ruta of rutas) {
          destino.add(`${metodo.toUpperCase()} ${combinarRutas(prefijo, ruta)}`);
        }
      }
      continue;
    }

    // Un router montado con app.use() conserva su pila interna.
    if (capa.handle && Array.isArray(capa.handle.stack)) {
      const prefijoMontado = prefijoDeCapa(capa);
      if (prefijoMontado === null) continue;

      recolectarRutas(capa.handle.stack, combinarRutas(prefijo, prefijoMontado), destino, profundidad + 1);
    }
  }
}

function operacionesDocumentadas() {
  const documento = YAML.parse(fs.readFileSync(RUTA_ESPECIFICACION, 'utf8'));
  assert.ok(documento && typeof documento === 'object', 'openapi.yaml debe ser un objeto');
  assert.match(String(documento.openapi || ''), /^3\.1\./, 'openapi.yaml debe declarar OpenAPI 3.1');
  assert.ok(documento.paths && typeof documento.paths === 'object', 'openapi.yaml debe tener paths');

  const operaciones = new Set();

  for (const [ruta, definicion] of Object.entries(documento.paths)) {
    if (!definicion || typeof definicion !== 'object') continue;

    for (const metodo of Object.keys(definicion)) {
      if (!METODOS_HTTP.has(metodo)) continue;
      operaciones.add(`${metodo.toUpperCase()} ${ruta}`);
    }
  }

  return operaciones;
}

function operacionesDeExpress() {
  const operaciones = new Set();
  recolectarRutas(app._router.stack, '', operaciones);

  return new Set(
    [...operaciones].filter((operacion) => {
      const ruta = operacion.slice(operacion.indexOf(' ') + 1);
      if (ruta !== '/api' && !ruta.startsWith('/api/')) return false;

      // Los estáticos de Swagger UI no forman parte del contrato de la API.
      if (ruta.startsWith('/api/docs/')) return false;

      return true;
    })
  );
}

test('toda operación documentada existe en Express', () => {
  const documentadas = operacionesDocumentadas();
  const express = operacionesDeExpress();

  const faltantes = [...documentadas].filter(
    (operacion) => !express.has(operacion) && !RUTAS_SERVIDAS_POR_MIDDLEWARE.has(operacion)
  );

  assert.deepEqual(
    faltantes.sort(),
    [],
    `Operaciones documentadas sin ruta en Express:\n${faltantes.sort().join('\n')}`
  );
  assert.ok(
    documentadas.size >= 22,
    `Se esperaban al menos 22 operaciones documentadas; hay ${documentadas.size}`
  );
  assert.ok(express.size >= 22, `Se esperaban al menos 22 operaciones en Express; hay ${express.size}`);
});

test('toda ruta de la API en Express está documentada', () => {
  const documentadas = operacionesDocumentadas();
  const express = operacionesDeExpress();

  const noDocumentadas = [...express].filter(
    (operacion) => !documentadas.has(operacion) && !RUTAS_PENDIENTES_DE_OPENAPI.has(operacion)
  );

  assert.deepEqual(
    noDocumentadas.sort(),
    [],
    `Rutas de Express sin documentar en openapi.yaml:\n${noDocumentadas.sort().join('\n')}`
  );

  for (const operacion of RUTAS_PENDIENTES_DE_OPENAPI) {
    assert.ok(
      express.has(operacion),
      `La ruta pendiente ${operacion} ya no está montada; actualizá la lista de excepciones.`
    );
  }
});
