// ============================================================
// routes/opsRoutes.js
// Endpoints operativos: readiness con PostgreSQL y métricas en
// formato Prometheus. Se montan bajo /api en app.js.
//
// `/api/health` sigue siendo el liveness barato (no toca la base).
// `/api/ready` ejecuta SELECT 1 y responde 200 o 503.
// `/api/metrics` exige una sesión ADMIN o, si está configurado,
// el token `METRICS_TOKEN` en `Authorization: Bearer` o
// `x-metrics-token`.
// ============================================================
'use strict';

const crypto = require('crypto');
const express = require('express');
const { config } = require('../config/env');
const { getPool } = require('../config/db');
const { logger } = require('../lib/logger');
const { renderizarMetricas } = require('../lib/metrics');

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
  const usuario = req.session && req.session.user;

  if (usuario && usuario.role === 'admin') return next();

  if (config.metricsToken && tokenValido(tokenDeSolicitud(req), config.metricsToken)) {
    return next();
  }

  if (config.metricsToken) {
    res.set('WWW-Authenticate', 'Bearer realm="metrics"');
  }

  if (usuario) {
    return res.status(403).json({ error: 'Acceso solo para administradores' });
  }

  return res.status(401).json({ error: 'Debes iniciar sesión para acceder' });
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
