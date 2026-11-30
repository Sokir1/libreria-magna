-- ============================================================
-- 003_wishlist.sql
-- Migración incremental para separar la lista de deseos del
-- catálogo: crea wishlist_items con sus índices y comentarios.
--
-- Uso:
--   psql -U postgres -d libreria_pablito \
--     -f database/migrations/003_wishlist.sql
--
-- Es idempotente: puede ejecutarse varias veces. La definición de
-- la tabla y de los índices debe coincidir exactamente con
-- backend/database/database.sql y docker/initdb/01-schema.sql;
-- backend/test/unit/schemaSync.test.js lo verifica.
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- Lista de deseos
-- ------------------------------------------------------------
-- Separa "libro que quiero comprar" de "libro que ya tengo sin leer":
-- books guarda lo que está en casa y wishlist_items lo que todavía
-- falta comprar. bought_at marca la compra sin borrar el historial.
CREATE TABLE IF NOT EXISTS wishlist_items (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(300) NOT NULL,
  author VARCHAR(255) NOT NULL DEFAULT '',
  genre VARCHAR(100),
  priority INTEGER NOT NULL DEFAULT 3,
  price NUMERIC(10, 2),
  notes TEXT NOT NULL DEFAULT '',
  book_id INTEGER REFERENCES books(id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  bought_at TIMESTAMP,
  CONSTRAINT wishlist_items_priority_check
    CHECK (priority BETWEEN 1 AND 5),
  CONSTRAINT wishlist_items_price_check
    CHECK (price IS NULL OR price >= 0),
  CONSTRAINT wishlist_items_title_length_check
    CHECK (
      char_length(title) BETWEEN 1 AND 300
      AND char_length(btrim(title)) > 0
    )
);

COMMENT ON TABLE wishlist_items IS
  'Lista de deseos personal: libros que el usuario quiere comprar, separados del catálogo de libros que ya tiene.';
COMMENT ON COLUMN wishlist_items.id IS
  'Identificador interno del ítem de la lista de deseos.';
COMMENT ON COLUMN wishlist_items.user_id IS
  'Dueño del ítem. FK a users(id) con ON DELETE CASCADE.';
COMMENT ON COLUMN wishlist_items.title IS
  'Título que se quiere comprar; entre 1 y 300 caracteres y no puede ser solo espacios.';
COMMENT ON COLUMN wishlist_items.author IS
  'Autor o autora del libro; cadena vacía si no se conoce.';
COMMENT ON COLUMN wishlist_items.genre IS
  'Género opcional. La API lo valida contra el catálogo GENEROS de schemas/comunes.js.';
COMMENT ON COLUMN wishlist_items.priority IS
  'Prioridad de compra entera de 1 (más alta) a 5 (más baja); por defecto 3.';
COMMENT ON COLUMN wishlist_items.price IS
  'Precio estimado opcional en la moneda de la persona; NULL si no se cargó.';
COMMENT ON COLUMN wishlist_items.notes IS
  'Nota personal breve; cadena vacía si no hay nota.';
COMMENT ON COLUMN wishlist_items.book_id IS
  'Libro opcional del catálogo con el que se relaciona el deseo; NULL si no aplica.';
COMMENT ON COLUMN wishlist_items.created_at IS
  'Fecha en que se agregó el ítem a la lista de deseos.';
COMMENT ON COLUMN wishlist_items.bought_at IS
  'Fecha en que se compró el libro; NULL mientras siga pendiente.';

-- Lista de deseos: pendientes ordenados por prioridad (1 = más alta)
--   SELECT * FROM wishlist_items WHERE user_id = $1 ORDER BY priority ASC;
CREATE INDEX IF NOT EXISTS idx_wishlist_user_priority
  ON wishlist_items (user_id, priority ASC, created_at DESC);
COMMENT ON INDEX idx_wishlist_user_priority IS
  'Acelera el listado de la lista de deseos por prioridad y fecha, y cubre la FK del usuario para el borrado en cascada.';

-- Lista de deseos: separar pendientes de comprados.
--   SELECT * FROM wishlist_items WHERE user_id = $1 AND bought_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_wishlist_user_bought
  ON wishlist_items (user_id, bought_at);
COMMENT ON INDEX idx_wishlist_user_bought IS
  'Acelera el filtro pendientes/comprados de la lista de deseos.';

COMMIT;
