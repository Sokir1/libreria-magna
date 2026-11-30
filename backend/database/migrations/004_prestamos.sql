-- ============================================================
-- 004_prestamos.sql
-- Migración incremental para registrar los préstamos de libros:
-- crea loans con su vencimiento, devolución e índices.
--
-- Uso:
--   psql -U postgres -d libreria_pablito \
--     -f database/migrations/004_prestamos.sql
--
-- Es idempotente: puede ejecutarse varias veces. La definición de
-- la tabla y de los índices debe coincidir exactamente con
-- backend/database/database.sql y docker/initdb/01-schema.sql;
-- backend/test/unit/schemaSync.test.js lo verifica.
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- Préstamos
-- ------------------------------------------------------------
-- Un libro puede prestarse varias veces a lo largo del tiempo: cada
-- fila es un préstamo con su vencimiento y, si ya volvió, su fecha de
-- devolución. `returned_at IS NULL` significa que sigue en préstamo.
CREATE TABLE IF NOT EXISTS loans (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  loaned_to VARCHAR(120) NOT NULL,
  loaned_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  due_date DATE NOT NULL,
  returned_at TIMESTAMP,
  notes TEXT NOT NULL DEFAULT '',
  CONSTRAINT loans_loaned_to_length_check
    CHECK (
      char_length(loaned_to) BETWEEN 1 AND 120
      AND char_length(btrim(loaned_to)) > 0
    )
);

COMMENT ON TABLE loans IS
  'Préstamos de libros de la biblioteca personal: a quién, desde cuándo, hasta cuándo y cuándo volvió.';
COMMENT ON COLUMN loans.id IS
  'Identificador interno del préstamo.';
COMMENT ON COLUMN loans.user_id IS
  'Dueño del libro que se presta. FK a users(id) con ON DELETE CASCADE.';
COMMENT ON COLUMN loans.book_id IS
  'Libro prestado. FK a books(id) con ON DELETE CASCADE; el servicio exige que sea del mismo usuario.';
COMMENT ON COLUMN loans.loaned_to IS
  'Nombre de la persona a la que se prestó; entre 1 y 120 caracteres y no puede ser solo espacios.';
COMMENT ON COLUMN loans.loaned_at IS
  'Fecha y hora en que salió el libro; por defecto, el momento del alta.';
COMMENT ON COLUMN loans.due_date IS
  'Fecha de vencimiento del préstamo; se compara con CURRENT_DATE para marcarlo vencido.';
COMMENT ON COLUMN loans.returned_at IS
  'Momento en que volvió el libro; NULL mientras siga prestado.';
COMMENT ON COLUMN loans.notes IS
  'Nota personal breve sobre el préstamo; cadena vacía si no hay nota.';

-- Préstamos: listado del usuario por fecha del préstamo.
CREATE INDEX IF NOT EXISTS idx_loans_user_loaned
  ON loans (user_id, loaned_at DESC, id DESC);
COMMENT ON INDEX idx_loans_user_loaned IS
  'Acelera GET /api/loans por usuario (ORDER BY loaned_at DESC, id DESC) y cubre la FK para el borrado en cascada.';

-- Préstamos: historial por libro.
CREATE INDEX IF NOT EXISTS idx_loans_book_loaned
  ON loans (book_id, loaned_at DESC, id DESC);
COMMENT ON INDEX idx_loans_book_loaned IS
  'Acelera el historial de préstamos de un libro concreto.';

-- Préstamos: filtro por estado (devuelto, activo o vencido).
CREATE INDEX IF NOT EXISTS idx_loans_user_returned_due
  ON loans (user_id, returned_at, due_date);
COMMENT ON INDEX idx_loans_user_returned_due IS
  'Acelera los filtros state=active|returned|overdue del listado de préstamos.';

COMMIT;
