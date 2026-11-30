// ============================================================
// services/auditService.js
// Registro de eventos de seguridad en la tabla `audit_logs`.
//
// La auditoría es un efecto secundario: un fallo al escribir el log
// nunca debe tumbar la operación de negocio. Por eso `registrar`
// captura cualquier error, lo deja en el logger y devuelve `false`.
// También es seguro con el fakePool de las pruebas unitarias, que
// responde a cualquier consulta sin una tabla real.
// ============================================================
'use strict';

const { getPool } = require('../config/db');
const { logger } = require('../lib/logger');

const ACCIONES = Object.freeze({
  AUTH_LOGIN: 'AUTH_LOGIN',
  AUTH_LOGIN_FAILED: 'AUTH_LOGIN_FAILED',
  AUTH_REGISTER: 'AUTH_REGISTER',
  AUTH_PASSWORD_CHANGED: 'AUTH_PASSWORD_CHANGED',
  AUTH_PASSWORD_CHANGE_FAILED: 'AUTH_PASSWORD_CHANGE_FAILED',
  USER_ROLE_CHANGED: 'USER_ROLE_CHANGED',
  USER_DELETED: 'USER_DELETED',
});

const LARGO_MAXIMO_IP = 45;

/** Obtiene la IP del cliente tal como la ve Express (respeta `trust proxy`). */
function obtenerIp(req) {
  if (!req) return null;

  const ip = req.ip || (req.socket && req.socket.remoteAddress) || null;
  if (typeof ip !== 'string' || ip.trim() === '') return null;

  return ip.trim().slice(0, LARGO_MAXIMO_IP);
}

/**
 * Inserta un evento de auditoría.
 *
 * @param {object} evento
 * @param {string} evento.accion Acción del catálogo `ACCIONES`.
 * @param {number|null} [evento.actorUserId] Usuario que ejecuta la acción.
 * @param {string|null} [evento.targetType] Tipo de recurso afectado.
 * @param {number|null} [evento.targetId] Id del recurso afectado.
 * @param {object|null} [evento.metadata] Datos adicionales en JSONB.
 * @param {string|null} [evento.ipAddress] IP; si falta se toma de `req`.
 * @param {import('express').Request} [evento.req] Petición original.
 * @returns {Promise<boolean>} `true` si se guardó, `false` si se ignoró el fallo.
 */
async function registrar({
  accion,
  actorUserId = null,
  targetType = null,
  targetId = null,
  metadata = null,
  ipAddress = null,
  req = null,
} = {}) {
  if (typeof accion !== 'string' || accion.trim() === '') {
    throw new TypeError('registrar requiere una acción de auditoría');
  }

  const valores = [
    actorUserId ?? null,
    accion,
    targetType ?? null,
    targetId ?? null,
    metadata ?? null,
    ipAddress ?? obtenerIp(req),
  ];

  try {
    await getPool().query(
      `INSERT INTO audit_logs
         (actor_user_id, action, target_type, target_id, metadata, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      valores
    );
    return true;
  } catch (error) {
    const log = (req && req.log) || logger;
    log.warn({ err: error, accion, actorUserId: valores[0] }, 'No se pudo registrar el evento de auditoría');
    return false;
  }
}

module.exports = {
  ACCIONES,
  // Alias explícito para quien prefiera el nombre del dominio en inglés.
  ACCIONES_AUDITORIA: ACCIONES,
  obtenerIp,
  registrar,
  registrarEvento: registrar,
};
