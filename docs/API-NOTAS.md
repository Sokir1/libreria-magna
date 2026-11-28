# Notas técnicas de la API

Documento corto con las decisiones de la capa de datos y lo que queda
coordinado con otras tareas. La referencia de endpoints está en
[`API.md`](./API.md).

## Compatibilidad y contrato

- `GET /api/books`, `GET /api/books/search` y `GET /api/users` devuelven
  `{ data, meta }`. Para no romper el frontend actual se mantienen los alias
  `books` y `users` con **la página actual**; no sirven para calcular totales.
  El frontend debe migrar a `data` + `meta`.
- `GET /api/books?all=true` se conserva solo para administradores y devuelve la
  lista completa sin paginar. Es una excepción legada para el panel de admin;
  cuando el frontend use `meta.total`, puede eliminarse.
- Los nombres de rutas y de campos existentes (`title`, `author`, `genre`,
  `status`, `rating`, `notes`, `cover_url`) no cambiaron.
- Se agregó `PUT /api/auth/profile` para que el esquema `perfilActualizar`
  tenga un endpoint real: acepta `name` y `avatar_url`.

## Permisos

- `GET`, `PUT` y `DELETE /api/books/:id` verifican propiedad en la misma
  sentencia SQL (`WHERE id = $1 AND (es_admin OR user_id = $2)`). Si no hay
  fila, el controlador responde `404`, nunca `403`, para no revelar existencia.
- `POST /api/books` toma `user_id` de `req.session.user.id`. Los campos
  desconocidos del body se descartan, así que un `user_id` inyectado no llega
  al servicio.
- `/api/users` sigue siendo solo para administradores. `requireAuth` y
  `requireAdmin` no se modificaron.

## Validación

- Cada operación tiene su esquema zod en `backend/schemas/` y se aplica con
  `validate`, `validateQuery`, `validateParams` o `validateBody`.
- El middleware reemplaza `req.params`, `req.query` y `req.body` por el valor
  parseado, con coerción de tipos. Para `req.query` se define una propiedad
  propia porque Express 4 lo expone como getter del prototipo.
- Los parámetros de query vacíos equivalen a ausentes. Los campos desconocidos
  del body se descartan.
- `cover_url` y `avatar_url` aceptan solo `http(s)` o cadena vacía; se evita
  guardar esquemas como `javascript:`.

## SQL y paginación

- Todo el SQL usa placeholders `$n`. `sort` se traduce con una lista blanca
  (`updated_at`, `title`, `author`, `rating`) y `order` solo puede ser
  `ASC`/`DESC`; nunca se interpola entrada del cliente.
- La búsqueda usa `ILIKE ... ESCAPE '\'` y escapa `%`, `_` y `\`, de modo que
  `q` se interpreta literalmente.
- `getBooks` y `getUsers` hacen una consulta de `COUNT(*)` y otra de filas.
  Ambas comparten los mismos filtros y valores.
- `getStats` resuelve total, estados y promedio en **una sola consulta** con
  `COUNT(*) FILTER (WHERE ...)` y `AVG(...) FILTER (WHERE rating > 0)`.
- No hay operaciones de escritura que toquen más de una tabla: crear,
  actualizar y borrar un libro son sentencias atómicas; borrar un usuario usa
  `ON DELETE CASCADE`. Por eso no se agregan transacciones. Si en el futuro se
  suma auditoría o una operación multi-tabla, debe abrirse una transacción
  explícita. Para consistencia estricta entre `COUNT` y página se podría usar
  `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`; hoy no se considera
  necesario.

## Índices propuestos

La tarea de base de datos es dueña de `backend/database/**`; estos índices no
se aplicaron desde esta rama. Se proponen para el listado filtrado y ordenado:

```sql
-- Filtro por estado + orden por actividad dentro de la biblioteca.
CREATE INDEX IF NOT EXISTS idx_books_user_status_updated
  ON books (user_id, status, updated_at DESC);

-- Orden alfabético por título y autor dentro de un usuario.
CREATE INDEX IF NOT EXISTS idx_books_user_title_lower
  ON books (user_id, LOWER(title));
CREATE INDEX IF NOT EXISTS idx_books_user_author_lower
  ON books (user_id, LOWER(author));

-- Orden por calificación.
CREATE INDEX IF NOT EXISTS idx_books_user_rating
  ON books (user_id, rating DESC);

-- Panel de administración: listado por fecha y filtro por rol.
CREATE INDEX IF NOT EXISTS idx_users_created_at
  ON users (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_users_role_created
  ON users (role, created_at DESC);

-- Búsqueda ILIKE '%texto%' (requiere pg_trgm; la tarea de datos ya
-- propone índices trigram equivalentes).
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS idx_books_title_trgm
  ON books USING GIN (LOWER(title) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_books_author_trgm
  ON books USING GIN (LOWER(author) gin_trgm_ops);
```

## Deuda de esquema detectada (fuera de esta tarea)

El esquema actual limita `users.name` a `VARCHAR(100)` y `users.email` a
`VARCHAR(150)`, mientras que la API valida hasta 120 y 254 caracteres,
respectivamente. Además, `books.title` sigue en `VARCHAR(255)` en esta rama y
la API permite 300. La migración de la tarea de datos ya amplía `books.title` a
300; para las columnas de usuarios se propone:

```sql
ALTER TABLE users ALTER COLUMN name TYPE VARCHAR(120);
ALTER TABLE users ALTER COLUMN email TYPE VARCHAR(254);
```

Mientras no se apliquen, un valor válido para zod pero más largo que la columna
se traduce en `400` (código PostgreSQL `22001`) en lugar de `500`.

## Logging y errores

- No quedan `console.log` ni `console.error` en controladores ni servicios.
- Los errores esperados se responden con `{ error, detalles?, requestId? }`
  desde `controllers/helpers.js`; los no controlados llegan al manejador
  global de `app.js`, que pertenece a otra tarea.
- `requestId` se agrega si el middleware de correlación define `req.id` o
  `req.requestId`. Esta capa no lo genera ni depende de que exista.
- `asyncHandler` vive en `controllers/helpers.js`; no se creó
  `backend/lib/asyncHandler.js` porque ese archivo pertenece a otra tarea.
