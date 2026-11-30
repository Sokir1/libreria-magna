-- ============================================================
-- 001_indices_y_restricciones.sql
-- Migración incremental para bases creadas con la versión anterior
-- de database.sql. Añade restricciones, defaults, NOT NULL, índices
-- y comentarios sin renombrar tablas ni columnas.
--
-- Uso:
--   psql -U postgres -d libreria_pablito \
--     -f database/migrations/001_indices_y_restricciones.sql
--
-- Es idempotente: puede ejecutarse varias veces. Normaliza datos
-- legados antes de endurecer el esquema; si encuentra filas que no
-- puede corregir (por ejemplo, correos duplicados al ignorar
-- mayúsculas), lo informa con NOTICE y añade la restricción como
-- NOT VALID para no bloquear la migración.
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 0. Extensión para búsquedas con comodín inicial
-- ------------------------------------------------------------
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
EXCEPTION
  WHEN insufficient_privilege OR feature_not_supported OR undefined_file THEN
    RAISE NOTICE 'pg_trgm no está disponible (%); se omiten los índices trigram.', SQLERRM;
END
$$;

-- ------------------------------------------------------------
-- 1. Normalizar datos legados antes de aplicar NOT NULL / CHECK
-- ------------------------------------------------------------
UPDATE users SET role = 'user' WHERE role IS NULL;
UPDATE users SET avatar_url = '' WHERE avatar_url IS NULL;
UPDATE users SET created_at = CURRENT_TIMESTAMP WHERE created_at IS NULL;

UPDATE books SET genre = 'General' WHERE genre IS NULL OR btrim(genre) = '';
UPDATE books SET status = 'por_leer' WHERE status IS NULL;
UPDATE books SET rating = 0 WHERE rating IS NULL;
UPDATE books SET notes = '' WHERE notes IS NULL;
UPDATE books SET cover_url = '' WHERE cover_url IS NULL;
UPDATE books SET created_at = CURRENT_TIMESTAMP WHERE created_at IS NULL;
UPDATE books SET updated_at = CURRENT_TIMESTAMP WHERE updated_at IS NULL;
UPDATE books SET updated_at = created_at WHERE updated_at < created_at;
UPDATE books SET title = btrim(title) WHERE title <> btrim(title);
UPDATE books SET author = btrim(author) WHERE author <> btrim(author);

-- Alineamos los correos con la forma en que el código busca las cuentas
-- (login, registro, Google OAuth y seed usan LOWER()). Si normalizar
-- generaría un duplicado, se deja la fila como está y se avisa.
UPDATE users u
SET email = lower(btrim(u.email))
WHERE u.email <> lower(btrim(u.email))
  AND NOT EXISTS (
    SELECT 1
    FROM users other
    WHERE other.id <> u.id
      AND lower(btrim(other.email)) = lower(btrim(u.email))
  );

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM users
    GROUP BY lower(email)
    HAVING COUNT(*) > 1
  ) THEN
    RAISE NOTICE 'Hay correos que difieren solo en mayúsculas; users_email_lowercase_check quedará NOT VALID. Resolvé los duplicados y ejecutá VALIDATE CONSTRAINT.';
  END IF;
END
$$;

-- ------------------------------------------------------------
-- 2. Ensanchar title a 300 caracteres (la columna previa era 255)
-- ------------------------------------------------------------
ALTER TABLE books ALTER COLUMN title TYPE VARCHAR(300);

-- ------------------------------------------------------------
-- 3. Defaults y NOT NULL que el código ya asume
-- ------------------------------------------------------------
ALTER TABLE users ALTER COLUMN role SET DEFAULT 'user';
ALTER TABLE users ALTER COLUMN avatar_url SET DEFAULT '';
ALTER TABLE users ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE users ALTER COLUMN role SET NOT NULL;
ALTER TABLE users ALTER COLUMN avatar_url SET NOT NULL;
ALTER TABLE users ALTER COLUMN created_at SET NOT NULL;

ALTER TABLE books ALTER COLUMN genre SET DEFAULT 'General';
ALTER TABLE books ALTER COLUMN status SET DEFAULT 'por_leer';
ALTER TABLE books ALTER COLUMN rating SET DEFAULT 0;
ALTER TABLE books ALTER COLUMN notes SET DEFAULT '';
ALTER TABLE books ALTER COLUMN cover_url SET DEFAULT '';
ALTER TABLE books ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE books ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE books ALTER COLUMN genre SET NOT NULL;
ALTER TABLE books ALTER COLUMN status SET NOT NULL;
ALTER TABLE books ALTER COLUMN rating SET NOT NULL;
ALTER TABLE books ALTER COLUMN notes SET NOT NULL;
ALTER TABLE books ALTER COLUMN cover_url SET NOT NULL;
ALTER TABLE books ALTER COLUMN created_at SET NOT NULL;
ALTER TABLE books ALTER COLUMN updated_at SET NOT NULL;

-- ------------------------------------------------------------
-- 4. Restricciones CHECK con nombre estable
--    Si los datos legados no las cumplen, se agregan NOT VALID:
--    rigen para filas nuevas y se pueden validar más tarde.
-- ------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'users'::regclass AND conname = 'users_role_check'
  ) THEN
    BEGIN
      ALTER TABLE users ADD CONSTRAINT users_role_check
        CHECK (role IN ('user', 'admin', 'visitante'));
    EXCEPTION WHEN check_violation THEN
      ALTER TABLE users ADD CONSTRAINT users_role_check
        CHECK (role IN ('user', 'admin', 'visitante')) NOT VALID;
      RAISE NOTICE 'users_role_check agregada como NOT VALID: hay roles fuera del catálogo.';
    END;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'users'::regclass AND conname = 'users_email_lowercase_check'
  ) THEN
    BEGIN
      ALTER TABLE users ADD CONSTRAINT users_email_lowercase_check
        CHECK (email = LOWER(email));
    EXCEPTION WHEN check_violation THEN
      ALTER TABLE users ADD CONSTRAINT users_email_lowercase_check
        CHECK (email = LOWER(email)) NOT VALID;
      RAISE NOTICE 'users_email_lowercase_check agregada como NOT VALID: hay correos con mayúsculas.';
    END;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'books'::regclass AND conname = 'books_status_check'
  ) THEN
    BEGIN
      ALTER TABLE books ADD CONSTRAINT books_status_check
        CHECK (status IN ('por_leer', 'leyendo', 'leido', 'abandonado'));
    EXCEPTION WHEN check_violation THEN
      ALTER TABLE books ADD CONSTRAINT books_status_check
        CHECK (status IN ('por_leer', 'leyendo', 'leido', 'abandonado')) NOT VALID;
      RAISE NOTICE 'books_status_check agregada como NOT VALID: hay estados fuera del catálogo.';
    END;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'books'::regclass AND conname = 'books_rating_check'
  ) THEN
    BEGIN
      ALTER TABLE books ADD CONSTRAINT books_rating_check
        CHECK (rating BETWEEN 0 AND 5);
    EXCEPTION WHEN check_violation THEN
      ALTER TABLE books ADD CONSTRAINT books_rating_check
        CHECK (rating BETWEEN 0 AND 5) NOT VALID;
      RAISE NOTICE 'books_rating_check agregada como NOT VALID: hay valoraciones fuera de 0..5.';
    END;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'books'::regclass AND conname = 'books_title_length_check'
  ) THEN
    BEGIN
      ALTER TABLE books ADD CONSTRAINT books_title_length_check
        CHECK (
          char_length(title) BETWEEN 1 AND 300
          AND char_length(btrim(title)) > 0
        );
    EXCEPTION WHEN check_violation THEN
      ALTER TABLE books ADD CONSTRAINT books_title_length_check
        CHECK (
          char_length(title) BETWEEN 1 AND 300
          AND char_length(btrim(title)) > 0
        ) NOT VALID;
      RAISE NOTICE 'books_title_length_check agregada como NOT VALID: hay títulos vacíos o demasiado largos.';
    END;
  END IF;
END
$$;

-- ------------------------------------------------------------
-- 5. Índices
-- ------------------------------------------------------------
-- Listado por usuario (getBooks): WHERE user_id = $1 ORDER BY updated_at DESC
CREATE INDEX IF NOT EXISTS idx_books_user_updated
  ON books (user_id, updated_at DESC);
COMMENT ON INDEX idx_books_user_updated IS
  'Acelera el listado por usuario (WHERE user_id = $1 ORDER BY updated_at DESC) y cubre la FK para el borrado en cascada.';

-- Estadísticas por usuario y estado (getStats): WHERE user_id = $1 AND status = ...
CREATE INDEX IF NOT EXISTS idx_books_user_status
  ON books (user_id, status);
COMMENT ON INDEX idx_books_user_status IS
  'Acelera getStats (COUNT por usuario y estado) y los filtros por estado.';

-- Panel de administración: listado global ORDER BY updated_at DESC
CREATE INDEX IF NOT EXISTS idx_books_updated_at
  ON books (updated_at DESC);
COMMENT ON INDEX idx_books_updated_at IS
  'Acelera el listado global del panel de administración (ORDER BY updated_at DESC).';

-- Igualdad, prefijos y orden sobre título/autor normalizados
CREATE INDEX IF NOT EXISTS idx_books_title_lower
  ON books (LOWER(title));
COMMENT ON INDEX idx_books_title_lower IS
  'Acelera comparaciones y búsquedas por prefijo sobre LOWER(title); el LIKE con comodín inicial usa idx_books_title_trgm.';

CREATE INDEX IF NOT EXISTS idx_books_author_lower
  ON books (LOWER(author));
COMMENT ON INDEX idx_books_author_lower IS
  'Acelera comparaciones y búsquedas por prefijo sobre LOWER(author); el LIKE con comodín inicial usa idx_books_author_trgm.';

-- La búsqueda de la API usa comodín inicial: LOWER(title) LIKE '%texto%'.
-- Solo los índices GIN de trigramas resuelven ese patrón.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
    CREATE INDEX IF NOT EXISTS idx_books_title_trgm
      ON books USING GIN (LOWER(title) gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS idx_books_author_trgm
      ON books USING GIN (LOWER(author) gin_trgm_ops);
    COMMENT ON INDEX idx_books_title_trgm IS
      'Acelera la búsqueda actual de bookService: LOWER(title) LIKE ''%texto%''.';
    COMMENT ON INDEX idx_books_author_trgm IS
      'Acelera la búsqueda actual de bookService: LOWER(author) LIKE ''%texto%''.';
  ELSE
    RAISE NOTICE 'Sin pg_trgm: no se crean idx_books_title_trgm ni idx_books_author_trgm.';
  END IF;
END
$$;

-- Índices de la versión anterior que quedaron redundantes:
--   idx_users_email       duplica el índice de la restricción UNIQUE.
--   idx_books_user_id     es prefijo de idx_books_user_updated.
--   idx_books_status      lo cubre idx_books_user_status para las consultas de la app.
DROP INDEX IF EXISTS idx_users_email;
DROP INDEX IF EXISTS idx_books_user_id;
DROP INDEX IF EXISTS idx_books_status;

-- ------------------------------------------------------------
-- 6. Comentarios de tablas y columnas
-- ------------------------------------------------------------
COMMENT ON TABLE users IS
  'Cuentas de la aplicación. `password` guarda un hash bcrypt, nunca texto plano.';
COMMENT ON COLUMN users.id IS 'Identificador interno del usuario.';
COMMENT ON COLUMN users.name IS 'Nombre visible en la interfaz y en el panel de administración.';
COMMENT ON COLUMN users.email IS 'Correo único y normalizado en minúsculas; se usa para iniciar sesión.';
COMMENT ON COLUMN users.password IS
  'Hash bcrypt de la contraseña. Las cuentas de Google guardan un marcador no utilizable.';
COMMENT ON COLUMN users.role IS 'Rol de autorización: user (lector), admin o visitante.';
COMMENT ON COLUMN users.avatar_url IS 'URL opcional del avatar; cadena vacía si no tiene.';
COMMENT ON COLUMN users.created_at IS 'Fecha de alta de la cuenta.';

COMMENT ON TABLE books IS
  'Catálogo personal de libros. Cada fila pertenece a un único usuario y se elimina en cascada con él.';
COMMENT ON COLUMN books.id IS 'Identificador interno del libro.';
COMMENT ON COLUMN books.user_id IS 'Dueño del libro. FK a users(id) con ON DELETE CASCADE.';
COMMENT ON COLUMN books.title IS
  'Título del libro; entre 1 y 300 caracteres y no puede ser solo espacios.';
COMMENT ON COLUMN books.author IS 'Autor o autora del libro.';
COMMENT ON COLUMN books.genre IS
  'Género libre. La interfaz ofrece General, Ficción, No ficción, Fantasía, Ciencia ficción, Romance, Terror, Misterio, Historia, Filosofía, Ensayo, Biografía, Ciencia, Tecnología, Autoayuda, Poesía, Cómic y Otro.';
COMMENT ON COLUMN books.status IS 'Estado de lectura: por_leer, leyendo, leido o abandonado.';
COMMENT ON COLUMN books.rating IS 'Valoración entera de 0 a 5; 0 significa sin calificar.';
COMMENT ON COLUMN books.notes IS 'Nota personal breve; cadena vacía si no hay nota.';
COMMENT ON COLUMN books.cover_url IS 'URL opcional de la portada; cadena vacía si no hay imagen.';
COMMENT ON COLUMN books.created_at IS 'Fecha en que se agregó el libro al catálogo.';
COMMENT ON COLUMN books.updated_at IS 'Última modificación; bookService la actualiza al editar.';

COMMIT;
