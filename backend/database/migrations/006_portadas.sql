-- ============================================================
-- 006_portadas.sql
-- Migración incremental para admitir portadas subidas localmente:
-- la ruta relativa del archivo dentro del directorio de datos.
--
-- Uso:
--   psql -U postgres -d libreria_pablito \
--     -f database/migrations/006_portadas.sql
--
-- Es idempotente: puede ejecutarse varias veces. La definición de
-- la columna y su comentario debe coincidir exactamente con
-- backend/database/database.sql y docker/initdb/01-schema.sql;
-- backend/test/unit/schemaSync.test.js verifica esa paridad.
-- ============================================================

BEGIN;

-- La ruta se arma con identificadores numéricos y una extensión de la
-- lista blanca (png, jpg, webp). Nunca contiene la ruta absoluta ni
-- datos del nombre original enviado por el cliente.
ALTER TABLE books
  ADD COLUMN IF NOT EXISTS cover_path VARCHAR(255) NOT NULL DEFAULT '';

COMMENT ON COLUMN books.cover_url IS
  'URL opcional de la portada; cadena vacía si no hay imagen. Con una portada subida, la API expone acá el endpoint GET /api/books/{id}/cover.';

COMMENT ON COLUMN books.cover_path IS
  'Ruta relativa del archivo de portada dentro del directorio de datos (usuario/libro.ext); cadena vacía si no hay portada subida.';

COMMIT;
