-- ============================================================
-- 005_progreso_lectura.sql
-- Migración incremental para registrar el avance real de lectura:
-- páginas totales/leídas y fechas de inicio y fin en books.
--
-- Uso:
--   psql -U postgres -d libreria_pablito \
--     -f database/migrations/005_progreso_lectura.sql
--
-- Es idempotente: puede ejecutarse varias veces. La definición de
-- columnas, restricciones y comentarios debe coincidir exactamente
-- con backend/database/database.sql y docker/initdb/01-schema.sql;
-- backend/test/unit/schemaSync.test.js verifica esa paridad.
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- Progreso de lectura
-- ------------------------------------------------------------
-- Las columnas son opcionales (salvo pages_read, con 0 por defecto)
-- para que los libros ya cargados sigan siendo válidos sin backfill.
ALTER TABLE books ADD COLUMN IF NOT EXISTS pages_total INTEGER;
ALTER TABLE books ADD COLUMN IF NOT EXISTS pages_read INTEGER NOT NULL DEFAULT 0;
ALTER TABLE books ADD COLUMN IF NOT EXISTS started_at DATE;
ALTER TABLE books ADD COLUMN IF NOT EXISTS finished_at DATE;

COMMENT ON COLUMN books.pages_total IS
  'Total de páginas de la edición; NULL si no se conoce.';
COMMENT ON COLUMN books.pages_read IS
  'Páginas leídas hasta ahora; 0 si todavía no se registró avance.';
COMMENT ON COLUMN books.started_at IS
  'Fecha (sin hora) en que se comenzó la lectura; NULL si no se registró.';
COMMENT ON COLUMN books.finished_at IS
  'Fecha (sin hora) en que se terminó la lectura; requiere started_at y no puede ser anterior.';

-- PostgreSQL no admite ADD CONSTRAINT IF NOT EXISTS: se consulta
-- pg_constraint para que la migración sea idempotente.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'books_pages_total_check'
       AND conrelid = 'books'::regclass
  ) THEN
    ALTER TABLE books
      ADD CONSTRAINT books_pages_total_check
      CHECK (pages_total IS NULL OR pages_total > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'books_pages_read_check'
       AND conrelid = 'books'::regclass
  ) THEN
    ALTER TABLE books
      ADD CONSTRAINT books_pages_read_check
      CHECK (pages_read >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'books_pages_progress_check'
       AND conrelid = 'books'::regclass
  ) THEN
    ALTER TABLE books
      ADD CONSTRAINT books_pages_progress_check
      CHECK (pages_total IS NULL OR pages_read <= pages_total);
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'books_reading_dates_check'
       AND conrelid = 'books'::regclass
  ) THEN
    ALTER TABLE books
      ADD CONSTRAINT books_reading_dates_check
      CHECK (
        finished_at IS NULL
        OR (started_at IS NOT NULL AND finished_at >= started_at)
      );
  END IF;
END
$$;

COMMIT;
