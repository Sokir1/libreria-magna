-- ============================================================
-- 002_alinear_usuarios_y_auditoria.sql
-- Migración incremental para bases creadas con database.sql:
--   1. Alinea users.name y users.email con los límites de zod
--      (120 y 254 caracteres).
--   2. Crea audit_logs para los eventos de seguridad.
--
-- Uso:
--   psql -U postgres -d libreria_pablito \
--     -f database/migrations/002_alinear_usuarios_y_auditoria.sql
--
-- Es idempotente: puede ejecutarse varias veces.
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 1. Columnas de usuario alineadas con la API
-- ------------------------------------------------------------
-- Ensanchar no reescribe filas ni pierde datos; solo cambia el
-- límite declarado. El registro admite hasta 120 caracteres de
-- nombre y 254 de correo (RFC 5321) desde schemas/auth.js.
ALTER TABLE users ALTER COLUMN name TYPE VARCHAR(120);
ALTER TABLE users ALTER COLUMN email TYPE VARCHAR(254);

COMMENT ON COLUMN users.name IS
  'Nombre visible en la interfaz y en el panel de administración; hasta 120 caracteres.';
COMMENT ON COLUMN users.email IS
  'Correo único y normalizado en minúsculas; se usa para iniciar sesión y admite hasta 254 caracteres.';

-- ------------------------------------------------------------
-- 2. Auditoría de seguridad
-- ------------------------------------------------------------
-- `target_type` + `target_id` identifican el recurso afectado sin
-- acoplar la tabla a una FK polimórfica. Si se elimina el actor,
-- el evento se conserva y `actor_user_id` queda en NULL.
CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(64) NOT NULL,
  target_type VARCHAR(40),
  target_id INTEGER,
  metadata JSONB,
  ip_address VARCHAR(45),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

COMMENT ON TABLE audit_logs IS
  'Eventos de seguridad: login, registro, cambios de rol y bajas de usuarios.';
COMMENT ON COLUMN audit_logs.id IS
  'Identificador interno del evento.';
COMMENT ON COLUMN audit_logs.actor_user_id IS
  'Usuario autenticado que ejecuta la acción; NULL en un login fallido o si la cuenta se elimina.';
COMMENT ON COLUMN audit_logs.action IS
  'Acción registrada: AUTH_LOGIN, AUTH_LOGIN_FAILED, AUTH_REGISTER, USER_ROLE_CHANGED o USER_DELETED.';
COMMENT ON COLUMN audit_logs.target_type IS
  'Tipo del recurso afectado, por ejemplo user.';
COMMENT ON COLUMN audit_logs.target_id IS
  'Id del recurso afectado, por ejemplo users.id.';
COMMENT ON COLUMN audit_logs.metadata IS
  'Contexto libre del evento en JSONB; nunca incluye contraseñas ni hashes.';
COMMENT ON COLUMN audit_logs.ip_address IS
  'IP del cliente que originó la acción (IPv4 o IPv6, hasta 45 caracteres).';
COMMENT ON COLUMN audit_logs.created_at IS
  'Momento en que se registró el evento.';

-- Consultas del panel de auditoría y depuración por usuario.
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created
  ON audit_logs (actor_user_id, created_at DESC);
COMMENT ON INDEX idx_audit_logs_actor_created IS
  'Eventos de un actor ordenados del más reciente al más antiguo.';

CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created
  ON audit_logs (action, created_at DESC);
COMMENT ON INDEX idx_audit_logs_action_created IS
  'Filtro por acción (por ejemplo, logins fallidos) ordenado por fecha.';

CREATE INDEX IF NOT EXISTS idx_audit_logs_target
  ON audit_logs (target_type, target_id);
COMMENT ON INDEX idx_audit_logs_target IS
  'Eventos que afectaron a un mismo recurso.';

COMMIT;
