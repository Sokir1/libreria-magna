// ============================================================
// lib/metrics.js
// Registro mínimo de métricas en formato de texto Prometheus.
//
// No agrega dependencias: mantiene en memoria un contador de
// peticiones por método, ruta y estado, y un histograma de
// duración con cubos fijos. La ruta usa el patrón declarado en
// Express (`/api/books/:id`), no la URL concreta, para que la
// cantidad de series no crezca con cada id.
//
// Se expone desde routes/opsRoutes.js en `GET /api/metrics`.
// ============================================================
'use strict';

// Cubos en segundos recomendados para APIs HTTP rápidas.
const CUBOS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
const CUBO_INFINITO = '+Inf';

const contadores = new Map();
const histogramas = new Map();

function escaparEtiqueta(valor) {
  return String(valor).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

function claveDeSerie(metodo, ruta, estado) {
  return `${metodo}\u0000${ruta}\u0000${estado}`;
}

function normalizarRuta(ruta) {
  if (!ruta || ruta === '/') return ruta || '/';
  return ruta.length > 1 && ruta.endsWith('/') ? ruta.slice(0, -1) : ruta;
}

/**
 * Deriva la ruta de la petición a partir del patrón que resolvió Express.
 * Las peticiones que no llegaron a ninguna ruta (404) se agrupan bajo
 * `unmatched` para no crear una serie por cada URL inventada.
 */
function rutaDeSolicitud(req) {
  const patron = req.route && req.route.path;
  const base = req.baseUrl || '';

  if (typeof patron === 'string') {
    return normalizarRuta(`${base}${patron}`);
  }

  if (Array.isArray(patron) && patron.length > 0) {
    return normalizarRuta(`${base}${patron[0]}`);
  }

  return 'unmatched';
}

function observarSolicitud({ metodo, ruta, estado, duracionSegundos }) {
  const clave = claveDeSerie(metodo, ruta, estado);

  const contador = contadores.get(clave);
  if (contador) {
    contador.total += 1;
  } else {
    contadores.set(clave, { metodo, ruta, estado, total: 1 });
  }

  let histograma = histogramas.get(clave);
  if (!histograma) {
    histograma = {
      metodo,
      ruta,
      estado,
      suma: 0,
      total: 0,
      cubos: CUBOS.map(() => 0),
    };
    histogramas.set(clave, histograma);
  }

  histograma.suma += duracionSegundos;
  histograma.total += 1;

  // Los cubos se guardan ya acumulados, como exige el formato Prometheus.
  for (let indice = 0; indice < CUBOS.length; indice += 1) {
    if (duracionSegundos <= CUBOS[indice]) histograma.cubos[indice] += 1;
  }
}

function middlewareDeMetricas(req, res, next) {
  const inicio = process.hrtime.bigint();

  res.once('finish', () => {
    const duracionSegundos = Number(process.hrtime.bigint() - inicio) / 1e9;

    observarSolicitud({
      metodo: req.method || 'GET',
      ruta: rutaDeSolicitud(req),
      estado: String(res.statusCode || 0),
      duracionSegundos,
    });
  });

  next();
}

function compararSeries(a, b) {
  return a.metodo.localeCompare(b.metodo) || a.ruta.localeCompare(b.ruta) || a.estado.localeCompare(b.estado);
}

function etiquetas({ metodo, ruta, estado }) {
  return (
    `method="${escaparEtiqueta(metodo)}",` +
    `route="${escaparEtiqueta(ruta)}",` +
    `status="${escaparEtiqueta(estado)}"`
  );
}

function formatearDecimal(valor) {
  return Number(valor.toFixed(6)).toString();
}

/**
 * Genera el documento de texto que consume Prometheus. Se calcula en cada
 * raspado: el volumen de series está acotado por las rutas de la aplicación.
 */
function renderizarMetricas() {
  const lineas = [];

  lineas.push('# HELP process_uptime_seconds Tiempo desde el arranque del proceso.');
  lineas.push('# TYPE process_uptime_seconds gauge');
  lineas.push(`process_uptime_seconds ${process.uptime().toFixed(3)}`);

  lineas.push('# HELP process_resident_memory_bytes Memoria residente (RSS) del proceso.');
  lineas.push('# TYPE process_resident_memory_bytes gauge');
  lineas.push(`process_resident_memory_bytes ${process.memoryUsage().rss}`);

  lineas.push('# HELP http_requests_total Peticiones HTTP por método, ruta y estado.');
  lineas.push('# TYPE http_requests_total counter');
  for (const serie of [...contadores.values()].sort(compararSeries)) {
    lineas.push(`http_requests_total{${etiquetas(serie)}} ${serie.total}`);
  }

  lineas.push('# HELP http_request_duration_seconds Duración de las peticiones HTTP.');
  lineas.push('# TYPE http_request_duration_seconds histogram');
  for (const serie of [...histogramas.values()].sort(compararSeries)) {
    const etiquetaBase = etiquetas(serie);

    for (let indice = 0; indice < CUBOS.length; indice += 1) {
      lineas.push(
        `http_request_duration_seconds_bucket{${etiquetaBase},le="${CUBOS[indice]}"} ${serie.cubos[indice]}`
      );
    }
    lineas.push(`http_request_duration_seconds_bucket{${etiquetaBase},le="${CUBO_INFINITO}"} ${serie.total}`);
    lineas.push(`http_request_duration_seconds_sum{${etiquetaBase}} ${formatearDecimal(serie.suma)}`);
    lineas.push(`http_request_duration_seconds_count{${etiquetaBase}} ${serie.total}`);
  }

  return `${lineas.join('\n')}\n`;
}

// Solo pruebas: permite aislar cada caso sin reiniciar el proceso.
function reiniciarMetricasParaPruebas() {
  contadores.clear();
  histogramas.clear();
}

module.exports = {
  middlewareDeMetricas,
  renderizarMetricas,
  reiniciarMetricasParaPruebas,
};
