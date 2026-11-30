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
-- del esquema, aplicá después, en orden:
--   database/migrations/001_indices_y_restricciones.sql
--   database/migrations/002_alinear_usuarios_y_auditoria.sql
--   database/migrations/003_wishlist.sql
--   database/migrations/004_prestamos.sql
--   database/migrations/005_progreso_lectura.sql
--   database/migrations/006_portadas.sql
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
  -- Los anchos coinciden con schemas/auth.js: 120 para el nombre y
  -- 254 (RFC 5321) para el correo. Así un valor válido para zod nunca
  -- falla con SQLSTATE 22001.
  name VARCHAR(120) NOT NULL,
  email VARCHAR(254) NOT NULL UNIQUE,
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
  'Nombre visible en la interfaz y en el panel de administración; hasta 120 caracteres.';
COMMENT ON COLUMN users.email IS
  'Correo único y normalizado en minúsculas; se usa para iniciar sesión y admite hasta 254 caracteres.';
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
  -- Ruta relativa de la portada subida, dentro del directorio de datos
  -- del backend (por ejemplo 7/42.png). Vacía si no hay archivo local.
  cover_path VARCHAR(255) NOT NULL DEFAULT '',
  -- Progreso de lectura: páginas y fechas. Son opcionales para que los
  -- libros existentes sigan siendo válidos sin backfill.
  pages_total INTEGER,
  pages_read INTEGER NOT NULL DEFAULT 0,
  started_at DATE,
  finished_at DATE,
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
    ),
  CONSTRAINT books_pages_total_check
    CHECK (pages_total IS NULL OR pages_total > 0),
  CONSTRAINT books_pages_read_check
    CHECK (pages_read >= 0),
  CONSTRAINT books_pages_progress_check
    CHECK (pages_total IS NULL OR pages_read <= pages_total),
  CONSTRAINT books_reading_dates_check
    CHECK (
      finished_at IS NULL
      OR (started_at IS NOT NULL AND finished_at >= started_at)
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
  'Género libre. La interfaz ofrece General, Ficción, No ficción, Fantasía, Ciencia ficción, Romance, Terror, Misterio, Historia, Filosofía, Ensayo, Biografía, Ciencia, Tecnología, Autoayuda, Poesía, Cómic y Otro.';
COMMENT ON COLUMN books.status IS
  'Estado de lectura: por_leer, leyendo, leido o abandonado.';
COMMENT ON COLUMN books.rating IS
  'Valoración entera de 0 a 5; 0 significa sin calificar.';
COMMENT ON COLUMN books.notes IS
  'Nota personal breve; cadena vacía si no hay nota.';
COMMENT ON COLUMN books.cover_url IS
  'URL opcional de la portada; cadena vacía si no hay imagen. Con una portada subida, la API expone acá el endpoint GET /api/books/{id}/cover.';
COMMENT ON COLUMN books.cover_path IS
  'Ruta relativa del archivo de portada dentro del directorio de datos (usuario/libro.ext); cadena vacía si no hay portada subida.';
COMMENT ON COLUMN books.pages_total IS
  'Total de páginas de la edición; NULL si no se conoce.';
COMMENT ON COLUMN books.pages_read IS
  'Páginas leídas hasta ahora; 0 si todavía no se registró avance.';
COMMENT ON COLUMN books.started_at IS
  'Fecha (sin hora) en que se comenzó la lectura; NULL si no se registró.';
COMMENT ON COLUMN books.finished_at IS
  'Fecha (sin hora) en que se terminó la lectura; requiere started_at y no puede ser anterior.';
COMMENT ON COLUMN books.created_at IS
  'Fecha en que se agregó el libro al catálogo.';
COMMENT ON COLUMN books.updated_at IS
  'Última modificación; bookService la actualiza al editar.';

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

-- ------------------------------------------------------------
-- Auditoría de seguridad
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

-- ------------------------------------------------------------
-- Sesiones de Express
-- ------------------------------------------------------------
-- connect-pg-simple crea esta tabla al arrancar la aplicación
-- (createTableIfMissing), pero declararla en el esquema deja una
-- instalación nueva completa desde el primer arranque y documenta
-- las columnas que usa el almacén de sesiones.
CREATE TABLE IF NOT EXISTS session (
  sid VARCHAR NOT NULL,
  sess JSON NOT NULL,
  expire TIMESTAMP(6) NOT NULL,
  CONSTRAINT session_pkey PRIMARY KEY (sid)
);

COMMENT ON TABLE session IS
  'Sesiones de Express gestionadas por connect-pg-simple (sid, sess, expire).';
COMMENT ON COLUMN session.sid IS
  'Identificador de la sesión; es la clave primaria.';
COMMENT ON COLUMN session.sess IS
  'Contenido serializado de la sesión en JSON.';
COMMENT ON COLUMN session.expire IS
  'Vencimiento de la sesión; el almacén poda las filas vencidas cada 15 minutos.';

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

-- Auditoría: eventos recientes por actor, por acción y por recurso.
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

-- Poda del almacén de sesiones: DELETE FROM session WHERE expire < $1.
-- connect-pg-simple la ejecuta cada 15 minutos.
CREATE INDEX IF NOT EXISTS idx_session_expire
  ON session (expire);
COMMENT ON INDEX idx_session_expire IS
  'Acelera la poda periódica de sesiones vencidas del almacén de Express.';
