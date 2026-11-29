// ============================================================
// routes/opsRoutes.js
// Endpoints operativos: readiness con PostgreSQL y métricas en
// formato Prometheus. Se montan bajo /api en app.js.
//
// `/api/health` sigue siendo el liveness barato (no toca la base).
// `/api/ready` ejecuta SELECT 1 y responde 200 o 503.
// `/api/metrics` exige una sesión ADMIN revalidada contra PostgreSQL o,
// si está configurado, el token `METRICS_TOKEN` en `Authorization: Bearer`
// o `x-metrics-token`.
// ============================================================
'use strict';

const crypto = require('crypto');
const express = require('express');
const { config } = require('../config/env');
const { getPool } = require('../config/db');
const { logger } = require('../lib/logger');
const { renderizarMetricas } = require('../lib/metrics');
const { verificarUsuarioDeSesion } = require('../middleware/auth');

const router = express.Router();

function tokenDeSolicitud(req) {
  const autorizacion = String(req.get('authorization') || '').trim();
  const separador = autorizacion.indexOf(' ');

  if (separador > 0) {
    const esquema = autorizacion.slice(0, separador).toLowerCase();
    const valor = autorizacion.slice(separador + 1).trim();
    if (esquema === 'bearer' && valor) return valor;
  }

  const cabecera = String(req.get('x-metrics-token') || '').trim();
  return cabecera || null;
}

// Comparación de tiempo constante: no filtra cuántos caracteres coinciden.
function tokenValido(recibido, esperado) {
  if (!recibido || !esperado) return false;

  const recibidoBuffer = Buffer.from(recibido);
  const esperadoBuffer = Buffer.from(esperado);

  if (recibidoBuffer.length !== esperadoBuffer.length) return false;
  return crypto.timingSafeEqual(recibidoBuffer, esperadoBuffer);
}

function autorizarMetricas(req, res, next) {
  // Una sesión admin también se revalida contra la base (ADR 0007): un rol
  // degradado deja de ver métricas en la petición siguiente, sin esperar a
  // que venza la cookie. El token compartido no necesita esta consulta.
  const usuario = req.session && req.session.user;

  if (!usuario) return responderMetricas(req, res, next, { sesionValida: false, esAdmin: false });

  verificarUsuarioDeSesion(req)
    .then(({ estado }) => {
      responderMetricas(req, res, next, {
        sesionValida: estado === 'vigente',
        esAdmin: estado === 'vigente' && req.session.user.role === 'admin',
      });
    })
    .catch(next);
}

function tokenAceptado(req) {
  return Boolean(config.metricsToken) && tokenValido(tokenDeSolicitud(req), config.metricsToken);
}

function responderMetricas(req, res, next, { sesionValida, esAdmin }) {
  if (esAdmin || tokenAceptado(req)) return next();

  if (config.metricsToken) {
    res.set('WWW-Authenticate', 'Bearer realm="metrics"');
  }

  return sesionValida
    ? res.status(403).json({ error: 'Acceso solo para administradores' })
    : res.status(401).json({ error: 'Debes iniciar sesión para acceder' });
}

// Liveness ya existe en app.js. Este readiness sí consulta PostgreSQL.
router.get('/ready', async (req, res) => {
  try {
    await getPool().query('SELECT 1');
    res.json({ status: 'ready', database: 'up' });
  } catch (error) {
    const log = req.log || logger;
    log.warn({ err: error }, 'Readiness: PostgreSQL no respondió');
    res.status(503).json({ status: 'not_ready', database: 'down' });
  }
});

router.get('/metrics', autorizarMetricas, (_req, res) => {
  // res.end conserva el orden exacto del Content-Type que espera Prometheus.
  res.set('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
  res.set('Cache-Control', 'no-store');
  res.end(renderizarMetricas());
});

module.exports = router;
