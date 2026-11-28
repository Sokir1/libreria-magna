-- ============================================================
-- database.sql · Esquema de Librería Magna
-- Motor: PostgreSQL 14+ (probado en PostgreSQL 16)
--
-- Uso:
--   createdb -U postgres libreria_pablito
--   psql -U postgres -d libreria_pablito -f database/database.sql
--
-- Este archivo es idempotente: puede ejecutarse dos veces sobre la
-- misma base sin errores. Para bases creadas con una versión anterior
-- del esquema, aplicá después:
--   database/migrations/001_indices_y_restricciones.sql
--
-- El nombre interno de la base (`libreria_pablito`) se conserva por
-- compatibilidad con la versión académica del proyecto.
-- ============================================================

-- pg_trgm permite indexar búsquedas con comodín inicial (LIKE '%texto%'),
-- que un índice B-tree normal no puede resolver. Es una extensión
-- contrib incluida en las imágenes oficiales de PostgreSQL.
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
EXCEPTION
  WHEN insufficient_privilege OR feature_not_supported OR undefined_file THEN
    RAISE NOTICE 'pg_trgm no está disponible (%); se omiten los índices trigram.', SQLERRM;
END
$$;

-- ------------------------------------------------------------
-- Usuarios
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(150) NOT NULL UNIQUE,
  password VARCHAR(255) NOT NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'user',
  avatar_url VARCHAR(500) NOT NULL DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT users_role_check CHECK (role IN ('user', 'admin', 'visitante')),
  -- El registro, el login, Google OAuth y la semilla normalizan con
  -- LOWER(); la restricción impide que se cuele un correo con mayúsculas.
  CONSTRAINT users_email_lowercase_check CHECK (email = LOWER(email))
);

COMMENT ON TABLE users IS
  'Cuentas de la aplicación. `password` guarda un hash bcrypt, nunca texto plano.';
COMMENT ON COLUMN users.id IS
  'Identificador interno del usuario.';
COMMENT ON COLUMN users.name IS
  'Nombre visible en la interfaz y en el panel de administración.';
COMMENT ON COLUMN users.email IS
  'Correo único y normalizado en minúsculas; se usa para iniciar sesión.';
COMMENT ON COLUMN users.password IS
  'Hash bcrypt de la contraseña. Las cuentas de Google guardan un marcador no utilizable.';
COMMENT ON COLUMN users.role IS
  'Rol de autorización: user (lector), admin o visitante.';
COMMENT ON COLUMN users.avatar_url IS
  'URL opcional del avatar; cadena vacía si no tiene.';
COMMENT ON COLUMN users.created_at IS
  'Fecha de alta de la cuenta.';

-- ------------------------------------------------------------
-- Libros
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS books (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(300) NOT NULL,
  author VARCHAR(255) NOT NULL,
  genre VARCHAR(100) NOT NULL DEFAULT 'General',
  status VARCHAR(30) NOT NULL DEFAULT 'por_leer',
  rating INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  cover_url VARCHAR(500) NOT NULL DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT books_status_check
    CHECK (status IN ('por_leer', 'leyendo', 'leido', 'abandonado')),
  CONSTRAINT books_rating_check
    CHECK (rating BETWEEN 0 AND 5),
  CONSTRAINT books_title_length_check
    CHECK (
      char_length(title) BETWEEN 1 AND 300
      AND char_length(btrim(title)) > 0
    )
);

COMMENT ON TABLE books IS
  'Catálogo personal de libros. Cada fila pertenece a un único usuario y se elimina en cascada con él.';
COMMENT ON COLUMN books.id IS
  'Identificador interno del libro.';
COMMENT ON COLUMN books.user_id IS
  'Dueño del libro. FK a users(id) con ON DELETE CASCADE.';
COMMENT ON COLUMN books.title IS
  'Título del libro; entre 1 y 300 caracteres y no puede ser solo espacios.';
COMMENT ON COLUMN books.author IS
  'Autor o autora del libro.';
COMMENT ON COLUMN books.genre IS
  'Género libre. La interfaz ofrece General, Ficción, No ficción, Fantasía, Ciencia ficción, Romance, Terror, Misterio, Historia, Biografía, Ciencia, Tecnología, Autoayuda, Poesía, Cómic y Otro.';
COMMENT ON COLUMN books.status IS
  'Estado de lectura: por_leer, leyendo, leido o abandonado.';
COMMENT ON COLUMN books.rating IS
  'Valoración entera de 0 a 5; 0 significa sin calificar.';
COMMENT ON COLUMN books.notes IS
  'Nota personal breve; cadena vacía si no hay nota.';
COMMENT ON COLUMN books.cover_url IS
  'URL opcional de la portada; cadena vacía si no hay imagen.';
COMMENT ON COLUMN books.created_at IS
  'Fecha en que se agregó el libro al catálogo.';
COMMENT ON COLUMN books.updated_at IS
  'Última modificación; bookService la actualiza al editar.';

-- ------------------------------------------------------------
-- Índices
-- ------------------------------------------------------------
-- Listado del dashboard y de la vista de libros:
--   SELECT * FROM books WHERE user_id = $1 ORDER BY updated_at DESC;
CREATE INDEX IF NOT EXISTS idx_books_user_updated
  ON books (user_id, updated_at DESC);
COMMENT ON INDEX idx_books_user_updated IS
  'Acelera el listado por usuario (WHERE user_id = $1 ORDER BY updated_at DESC) y cubre la FK para el borrado en cascada.';

-- Estadísticas del dashboard:
--   SELECT COUNT(*) FROM books WHERE user_id = $1 AND status = 'leido';
-- También sirve a cualquier filtro por estado dentro de la biblioteca.
CREATE INDEX IF NOT EXISTS idx_books_user_status
  ON books (user_id, status);
COMMENT ON INDEX idx_books_user_status IS
  'Acelera getStats (COUNT por usuario y estado) y los filtros por estado.';

-- Listado global del panel de administración:
--   SELECT ... FROM books JOIN users ... ORDER BY updated_at DESC;
CREATE INDEX IF NOT EXISTS idx_books_updated_at
  ON books (updated_at DESC);
COMMENT ON INDEX idx_books_updated_at IS
  'Acelera el listado global del panel de administración (ORDER BY updated_at DESC).';

-- Búsqueda exacta, por prefijo y orden alfabético normalizado:
--   ... WHERE LOWER(title) = $1
--   ... WHERE LOWER(title) LIKE 'cien%'
-- No acelera LIKE '%texto%' (comodín inicial): para eso están los GIN.
CREATE INDEX IF NOT EXISTS idx_books_title_lower
  ON books (LOWER(title));
COMMENT ON INDEX idx_books_title_lower IS
  'Acelera comparaciones y búsquedas por prefijo sobre LOWER(title); el LIKE con comodín inicial usa idx_books_title_trgm.';

CREATE INDEX IF NOT EXISTS idx_books_author_lower
  ON books (LOWER(author));
COMMENT ON INDEX idx_books_author_lower IS
  'Acelera comparaciones y búsquedas por prefijo sobre LOWER(author); el LIKE con comodín inicial usa idx_books_author_trgm.';

-- La búsqueda real de la API usa comodín inicial:
--   WHERE user_id = $1 AND (LOWER(title) LIKE '%texto%' OR LOWER(author) LIKE '%texto%')
-- Los índices GIN de trigramas sí resuelven ese patrón.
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
