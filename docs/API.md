# Referencia de la API

API HTTP/JSON de Librería Magna. Se sirve desde el mismo proceso Express que entrega el frontend, con `PORT` por defecto `3000` (`http://localhost:3000`). La referencia cubre las **18 rutas** registradas en `backend/app.js` y los tres routers de `backend/routes/`.

## Convenciones

- Todas las rutas de datos empiezan con `/api`.
- El cuerpo de las peticiones es JSON (`Content-Type: application/json`); `express.json()` y `express.urlencoded()` aceptan hasta **100 kb** por defecto.
- La autenticación usa la cookie de sesión **`connect.sid`** (firmada, `httpOnly`, `sameSite=lax`, 24 h). No hay cabecera `Authorization` ni tokens.
- Desde el navegador, las llamadas deben usar `credentials: 'include'` y el mismo origen. `frontend/js/main.js` centraliza esto en `apiFetch`.
- Las respuestas exitosas son objetos JSON; los errores de la API tienen la forma `{ "error": "mensaje" }`.
- Los identificadores son enteros `SERIAL`. Los `TIMESTAMP` se serializan como cadenas ISO 8601, por ejemplo `2026-01-15T12:00:00.000Z`.
- No hay versionado de API, paginación ni filtros genéricos.
- Una ruta `/api/*` desconocida no tiene manejador JSON: cae en el 404 HTML por defecto de Express.

### Códigos de estado usados

| Código | Significado en esta API |
| --- | --- |
| `200` | Operación correcta con cuerpo JSON. |
| `201` | Recurso creado: registro de usuario o alta de libro. |
| `302` | Redirección del flujo OAuth de Google. |
| `400` | Datos obligatorios ausentes o inválidos en las validaciones del controlador. |
| `401` | No hay sesión activa en una ruta protegida, o credenciales incorrectas. |
| `403` | Hay sesión, pero falta el rol o la propiedad del recurso. |
| `404` | El libro o usuario solicitado no existe (no siempre se comprueba; ver cada ruta). |
| `409` | Conflicto de unicidad: email ya registrado. |
| `500` | Error no controlado, incluido un fallo de PostgreSQL. |
| `503` | Google OAuth no configurado. |

En desarrollo (`NODE_ENV !== 'production'`) el `500` devuelve el mensaje original del error; en producción devuelve `{ "error": "Error interno del servidor" }`. El manejador global está en `backend/app.js`.

### Resumen de rutas

| # | Método | Ruta | Autenticación | Archivo |
| --- | --- | --- | --- | --- |
| 1 | `GET` | `/api/health` | Pública | `backend/app.js` |
| 2 | `POST` | `/api/auth/register` | Pública | `backend/routes/authRoutes.js` |
| 3 | `POST` | `/api/auth/login` | Pública | `backend/routes/authRoutes.js` |
| 4 | `POST` | `/api/auth/logout` | Pública (no exige sesión) | `backend/routes/authRoutes.js` |
| 5 | `GET` | `/api/auth/me` | Sesión opcional; responde `401` sin ella | `backend/routes/authRoutes.js` |
| 6 | `GET` | `/api/auth/google/status` | Pública | `backend/routes/authRoutes.js` |
| 7 | `GET` | `/api/auth/google` | Pública | `backend/routes/authRoutes.js` |
| 8 | `GET` | `/api/auth/google/callback` | Pública (retorno de Google) | `backend/routes/authRoutes.js` |
| 9 | `GET` | `/api/books` | Sesión | `backend/routes/bookRoutes.js` |
| 10 | `GET` | `/api/books/search` | Sesión | `backend/routes/bookRoutes.js` |
| 11 | `GET` | `/api/books/stats` | Sesión | `backend/routes/bookRoutes.js` |
| 12 | `GET` | `/api/books/:id` | Sesión + propiedad o admin | `backend/routes/bookRoutes.js` |
| 13 | `POST` | `/api/books` | Sesión | `backend/routes/bookRoutes.js` |
| 14 | `PUT` | `/api/books/:id` | Sesión + propiedad o admin | `backend/routes/bookRoutes.js` |
| 15 | `DELETE` | `/api/books/:id` | Sesión + propiedad o admin | `backend/routes/bookRoutes.js` |
| 16 | `GET` | `/api/users` | Admin | `backend/routes/userRoutes.js` |
| 17 | `PUT` | `/api/users/:id/role` | Admin | `backend/routes/userRoutes.js` |
| 18 | `DELETE` | `/api/users/:id` | Admin | `backend/routes/userRoutes.js` |

`requireAuth` comprueba `req.session.user`; `requireAdmin` comprueba además `role === 'admin'` (`backend/middleware/auth.js`).

---

## 1. Salud

### `GET /api/health`

Comprueba que el proceso Express responde. **No consulta PostgreSQL**.

- Autenticación: ninguna.
- Parámetros: ninguno.

**200**

```json
{ "status": "ok" }
```

---

## 2. Autenticación

### `POST /api/auth/register`

Crea un usuario con rol `user`, guarda el hash bcrypt de la contraseña, inicia sesión y devuelve el usuario sin la contraseña.

- Autenticación: ninguna.

| Campo | Tipo | Obligatorio | Reglas reales |
| --- | --- | --- | --- |
| `name` | string | Sí | Debe ser truthy; se guarda con `trim()`. Columna `VARCHAR(100)`. Un texto de solo espacios pasa la comprobación inicial y se guarda vacío. |
| `email` | string | Sí | Debe cumplir `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`; se normaliza a minúsculas al buscar y se guarda en minúsculas y sin espacios. Columna `VARCHAR(150) UNIQUE`. |
| `password` | string | Sí | Mínimo 6 caracteres. No hay máximo en la aplicación; bcrypt solo considera los primeros 72 bytes. Columna `VARCHAR(255)` para el hash. |
| `confirmPassword` | string | No | Si se envía, debe coincidir exactamente con `password`. |

**201**

```json
{
  "message": "Usuario registrado exitosamente",
  "user": {
    "id": 2,
    "name": "Ana Lectora",
    "email": "ana@example.com",
    "role": "user"
  }
}
```

La respuesta establece la cookie de sesión `connect.sid`.

**400** — faltan campos, email inválido, contraseña corta o confirmación distinta:

```json
{ "error": "Nombre, correo y contraseña son obligatorios" }
```

```json
{ "error": "El correo no tiene un formato válido" }
```

```json
{ "error": "La contraseña debe tener al menos 6 caracteres" }
```

```json
{ "error": "Las contraseñas no coinciden" }
```

**409** — el email ya existe:

```json
{ "error": "Ese correo ya está registrado" }
```

**500** — fallo de base de datos, por ejemplo un email de más de 150 caracteres o una carrera entre la comprobación y el `INSERT`.

### `POST /api/auth/login`

Verifica email y contraseña, crea `req.session.user` y devuelve el usuario.

- Autenticación: ninguna.

| Campo | Tipo | Obligatorio | Reglas reales |
| --- | --- | --- | --- |
| `email` | string | Sí | Se pasa a minúsculas; no se valida el formato en esta ruta. |
| `password` | string | Sí | Se compara con `bcrypt.compare`. |

**200**

```json
{
  "message": "Sesión iniciada",
  "user": {
    "id": 2,
    "name": "Ana Lectora",
    "email": "ana@example.com",
    "role": "user"
  }
}
```

La respuesta establece la cookie de sesión `connect.sid`.

**400** — falta email o contraseña:

```json
{ "error": "Correo y contraseña son obligatorios" }
```

**401** — usuario inexistente o contraseña incorrecta. El mensaje es el mismo en ambos casos para no revelar qué falló:

```json
{ "error": "Correo o contraseña incorrectos" }
```

**500** — error de PostgreSQL. No hay límite de intentos ni bloqueo de cuenta.

### `POST /api/auth/logout`

Destruye la sesión y borra la cookie `connect.sid`. No exige haber iniciado sesión.

- Autenticación: ninguna.

**200**

```json
{ "message": "Sesión cerrada" }
```

**500** — solo si falla `req.session.destroy`:

```json
{ "error": "Error al cerrar sesión" }
```

### `GET /api/auth/me`

Devuelve el usuario guardado en la sesión. No consulta PostgreSQL; si el rol cambió después del login, devuelve el rol de la sesión.

- Autenticación: ninguna en el router; el controlador responde `401` si no hay `req.session.user`.

**200**

```json
{
  "user": {
    "id": 2,
    "name": "Ana Lectora",
    "email": "ana@example.com",
    "role": "user"
  }
}
```

**401**

```json
{ "error": "No hay sesión activa" }
```

### `GET /api/auth/google/status`

Indica si el flujo de Google está configurado. No consulta PostgreSQL.

- Autenticación: ninguna.

**200**

```json
{ "configured": true }
```

`configured` es `true` solo si existen `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`.

### `GET /api/auth/google`

Inicia el flujo OAuth 2.0. Si faltan credenciales, no redirige: responde `503`.

- Autenticación: ninguna.
- Query: no usa parámetros propios. Passport envía `scope=profile email` y `prompt=select_account`.

**302** — redirección a `accounts.google.com` para autenticar.

**503**

```json
{
  "error": "Google Login no está configurado. Agrega GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET al archivo .env"
}
```

### `GET /api/auth/google/callback`

Retorno de Google. Passport busca el usuario por email; si no existe, lo crea con rol `user`, `avatar_url` de Google y la contraseña centinela `GOOGLE_AUTH_NO_PASSWORD`. Después copia el usuario a `req.session.user`.

- Autenticación: ninguna en el router; la valida Passport con el código de Google.

**302** — éxito: redirige a `/dashboard.html` y establece la cookie de sesión.

**302** — fallo de autenticación: redirige a `/login.html?error=google`.

No devuelve JSON en el camino normal. Un error interno de la estrategia o de la base llega al manejador global y produce `500`.

---

## 3. Libros

Todas las rutas de libros requieren `requireAuth`. La forma del libro es:

```json
{
  "id": 7,
  "user_id": 2,
  "title": "El nombre de la rosa",
  "author": "Umberto Eco",
  "genre": "Novela",
  "status": "leyendo",
  "rating": 4,
  "notes": "Segunda lectura.",
  "cover_url": "",
  "created_at": "2026-01-10T18:20:00.000Z",
  "updated_at": "2026-01-12T09:05:00.000Z"
}
```

Valores válidos de `status`: `por_leer`, `leyendo`, `leido`, `abandonado`. `rating`: entero de 0 a 5, o `null`. La columna `rating` permite `NULL`, aunque la creación usa `0` cuando no se envía.

### `GET /api/books`

Lista los libros del usuario de la sesión, ordenados por `updated_at` descendente.

- Autenticación: sesión (`requireAuth`).
- Query `all`: si vale exactamente `"true"` y el usuario es `admin`, devuelve todos los libros con `owner_name`. Para un usuario normal el parámetro se ignora.

**200** — usuario normal, o administrador sin `all=true`:

```json
{
  "books": [
    {
      "id": 7,
      "user_id": 2,
      "title": "El nombre de la rosa",
      "author": "Umberto Eco",
      "genre": "Novela",
      "status": "leyendo",
      "rating": 4,
      "notes": "Segunda lectura.",
      "cover_url": "",
      "created_at": "2026-01-10T18:20:00.000Z",
      "updated_at": "2026-01-12T09:05:00.000Z"
    }
  ]
}
```

**200** — administrador con `?all=true`: cada elemento agrega `owner_name` y el `SELECT` hace `JOIN` con `users`:

```json
{
  "books": [
    {
      "id": 7,
      "user_id": 2,
      "title": "El nombre de la rosa",
      "author": "Umberto Eco",
      "genre": "Novela",
      "status": "leyendo",
      "rating": 4,
      "notes": "Segunda lectura.",
      "cover_url": "",
      "created_at": "2026-01-10T18:20:00.000Z",
      "updated_at": "2026-01-12T09:05:00.000Z",
      "owner_name": "Ana Lectora"
    }
  ]
}
```

No hay paginación: devuelve todas las filas que correspondan.

**401**

```json
{ "error": "Debes iniciar sesión para acceder" }
```

### `GET /api/books/search`

Busca en los libros del usuario de la sesión por título o autor, sin distinguir mayúsculas. No busca en toda la base, ni siquiera para un administrador.

- Autenticación: sesión.
- Query `q`: texto de búsqueda. Si falta, está vacío o son solo espacios, responde `{ "books": [] }` sin consultar PostgreSQL.

**200**

```json
{
  "books": [
    {
      "id": 7,
      "user_id": 2,
      "title": "El nombre de la rosa",
      "author": "Umberto Eco",
      "genre": "Novela",
      "status": "leyendo",
      "rating": 4,
      "notes": "Segunda lectura.",
      "cover_url": "",
      "created_at": "2026-01-10T18:20:00.000Z",
      "updated_at": "2026-01-12T09:05:00.000Z"
    }
  ]
}
```

La consulta usa `LOWER(title) LIKE $2 OR LOWER(author) LIKE $2` con `%q%`. Los caracteres `%` y `_` del texto no se escapan: se comportan como comodines de `LIKE`.

**401** — sin sesión.

### `GET /api/books/stats`

Estadísticas del usuario de la sesión. Ejecuta cinco consultas secuenciales (`COUNT` de total, leídos, leyendo y por leer, y `AVG` de rating).

- Autenticación: sesión.

**200**

```json
{
  "stats": {
    "total": 4,
    "leidos": 2,
    "leyendo": 1,
    "por_leer": 1,
    "promedio_rating": "4.5"
  }
}
```

- `total`, `leidos`, `leyendo` y `por_leer` son enteros.
- `promedio_rating` es una **cadena** con un decimal, producida por `toFixed(1)`; vale `"0.0"` si no hay libros con `rating > 0`.
- El estado `abandonado` no tiene contador propio: suma al total, pero no a `leidos`, `leyendo` ni `por_leer`.

**401** — sin sesión.

### `GET /api/books/:id`

Devuelve un libro. Un administrador puede leer cualquier libro; un usuario normal solo el propio.

- Autenticación: sesión + propiedad.
- Parámetro `id`: entero. No se valida antes de consultar.

**200**

```json
{
  "book": {
    "id": 7,
    "user_id": 2,
    "title": "El nombre de la rosa",
    "author": "Umberto Eco",
    "genre": "Novela",
    "status": "leyendo",
    "rating": 4,
    "notes": "Segunda lectura.",
    "cover_url": "",
    "created_at": "2026-01-10T18:20:00.000Z",
    "updated_at": "2026-01-12T09:05:00.000Z"
  }
}
```

**401** — sin sesión.

**403** — el libro pertenece a otro usuario y el solicitante no es administrador:

```json
{ "error": "No tienes acceso a este libro" }
```

**404**

```json
{ "error": "Libro no encontrado" }
```

**500** — `id` no numérico: PostgreSQL rechaza el parámetro y el manejador global responde `500` en lugar de `400`.

### `POST /api/books`

Crea un libro para el usuario de la sesión. El `user_id` del cuerpo se ignora: siempre se usa `req.session.user.id`.

- Autenticación: sesión.

| Campo | Tipo | Obligatorio | Valor por defecto | Límite real |
| --- | --- | --- | --- | --- |
| `title` | string | Sí | — | Se recorta con `trim`; no puede quedar vacío. `VARCHAR(255)`. |
| `author` | string | Sí | — | Se recorta con `trim`; no puede quedar vacío. `VARCHAR(255)`. |
| `genre` | string | No | `"General"` | `VARCHAR(100)`. |
| `status` | string | No | `"por_leer"` | Uno de `por_leer`, `leyendo`, `leido`, `abandonado`; otro valor viola el `CHECK` y produce `500`. |
| `rating` | integer | No | `0` | 0 a 5; fuera de rango produce `500`. Un `null` se convierte en `0` por el `||` del servicio. |
| `notes` | string | No | `""` | `TEXT`; sin límite práctico en la aplicación. |
| `cover_url` | string | No | `""` | `VARCHAR(500)`; una URL más larga produce `500`. |

**201**

```json
{
  "message": "Libro agregado",
  "book": {
    "id": 8,
    "user_id": 2,
    "title": "Pedro Páramo",
    "author": "Juan Rulfo",
    "genre": "Novela",
    "status": "por_leer",
    "rating": 0,
    "notes": "",
    "cover_url": "",
    "created_at": "2026-01-15T12:00:00.000Z",
    "updated_at": "2026-01-15T12:00:00.000Z"
  }
}
```

**400** — título o autor ausente o vacío:

```json
{ "error": "El título es obligatorio" }
```

```json
{ "error": "El autor es obligatorio" }
```

**401** — sin sesión.

**500** — status o rating inválidos, texto más largo que la columna o fallo de conexión.

### `PUT /api/books/:id`

Actualiza un libro existente. La actualización es parcial en la práctica: los campos ausentes conservan el valor actual.

- Autenticación: sesión + propiedad (o administrador).
- Parámetro `id`: entero.

| Campo | Tipo | Comportamiento si falta o es `null` |
| --- | --- | --- |
| `title` | string | Conserva el actual. Un título vacío o de solo espacios también conserva el actual; no se puede dejar vacío por esta ruta. |
| `author` | string | Igual que `title`. |
| `genre` | string | Conserva el actual si falta o es vacío. |
| `status` | string | Conserva el actual si falta o es vacío; si se envía un valor inválido, PostgreSQL rechaza y responde `500`. |
| `rating` | integer | Conserva el actual si falta; `null` sí se escribe como `NULL`; fuera de 0–5 produce `500`. |
| `notes` | string | Conserva el actual si falta; `null` se escribe como `NULL`. |
| `cover_url` | string | Conserva el actual si falta; `null` se escribe como `NULL`. |

`updated_at` se actualiza a `CURRENT_TIMESTAMP` en cada `PUT` exitoso.

**200**

```json
{
  "message": "Libro actualizado",
  "book": {
    "id": 7,
    "user_id": 2,
    "title": "El nombre de la rosa",
    "author": "Umberto Eco",
    "genre": "Novela",
    "status": "leido",
    "rating": 5,
    "notes": "Terminado.",
    "cover_url": "",
    "created_at": "2026-01-10T18:20:00.000Z",
    "updated_at": "2026-01-20T10:30:00.000Z"
  }
}
```

**400** — esta ruta no tiene validaciones propias de campos obligatorios.

**401** — sin sesión.

**403**

```json
{ "error": "No tienes permiso para editar este libro" }
```

**404**

```json
{ "error": "Libro no encontrado" }
```

**500** — `id` no numérico o restricción de PostgreSQL.

### `DELETE /api/books/:id`

Elimina un libro. Un administrador puede eliminar el de cualquier usuario.

- Autenticación: sesión + propiedad (o administrador).
- Parámetro `id`: entero.

**200**

```json
{ "message": "Libro eliminado" }
```

**401** — sin sesión.

**403**

```json
{ "error": "No tienes permiso para eliminar este libro" }
```

**404**

```json
{ "error": "Libro no encontrado" }
```

**500** — `id` no numérico.

---

## 4. Usuarios

Todas las rutas requieren `requireAdmin`: sesión con `role === 'admin'`. Sin sesión devuelven `401`; con sesión de rol distinto, `403`.

### `GET /api/users`

Lista todos los usuarios, ordenados por `created_at` descendente. No incluye `password` ni `avatar_url`.

- Autenticación: administrador.

**200**

```json
{
  "users": [
    {
      "id": 1,
      "name": "Administrador",
      "email": "admin@example.com",
      "role": "admin",
      "created_at": "2026-01-01T10:00:00.000Z"
    }
  ]
}
```

**401**

```json
{ "error": "Debes iniciar sesión" }
```

**403**

```json
{ "error": "Acceso solo para administradores" }
```

### `PUT /api/users/:id/role`

Cambia el rol de un usuario.

- Autenticación: administrador.
- Parámetro `id`: entero.
- Cuerpo `role`: obligatorio, uno de `"user"`, `"admin"` o `"visitante"`.

**200**

```json
{
  "message": "Rol actualizado",
  "user": {
    "id": 2,
    "name": "Ana Lectora",
    "email": "ana@example.com",
    "role": "visitante"
  }
}
```

**400** — rol ausente o inválido:

```json
{ "error": "Rol invalido. Use \"user\", \"admin\" o \"visitante\"" }
```

**401** / **403** — no hay sesión / no es administrador.

**404**

```json
{ "error": "Usuario no encontrado" }
```

**500** — `id` no numérico.

Un administrador puede cambiar su propio rol por esta ruta; el frontend oculta el control para la propia cuenta (`frontend/js/admin.js`), pero la API no lo impide. El usuario afectado conserva el rol anterior en su sesión hasta volver a iniciar sesión.

### `DELETE /api/users/:id`

Elimina un usuario y, por la clave foránea `ON DELETE CASCADE`, todos sus libros.

- Autenticación: administrador.
- Parámetro `id`: entero.

**200**

```json
{ "message": "Usuario eliminado" }
```

**400** — intento de eliminar la propia cuenta:

```json
{ "error": "No puedes eliminar tu propio usuario" }
```

**401** / **403** — no hay sesión / no es administrador.

**500** — `id` no numérico.

**No devuelve `404`**: si el `id` es un entero válido pero el usuario no existe, la respuesta sigue siendo `200` con `{ "message": "Usuario eliminado" }`. La consulta `DELETE` no comprueba filas afectadas (`backend/controllers/userController.js`).

---

## Verificación de cobertura

| Router | Rutas |
| --- | --- |
| `backend/app.js` | 1 (`GET /api/health`) |
| `backend/routes/authRoutes.js` | 7 (`register`, `login`, `logout`, `me`, `google/status`, `google`, `google/callback`) |
| `backend/routes/bookRoutes.js` | 7 (`GET /`, `GET /search`, `GET /stats`, `GET /:id`, `POST /`, `PUT /:id`, `DELETE /:id`) |
| `backend/routes/userRoutes.js` | 3 (`GET /`, `PUT /:id/role`, `DELETE /:id`) |
| **Total** | **18** |

Para la vista de capas y el detalle del flujo interno, ver [ARCHITECTURE.md](ARCHITECTURE.md). Las decisiones de autenticación y sesión están en los ADR [0003](adr/0003-autenticacion-por-sesion.md) y [0005](adr/0005-sesiones-y-cookies.md).
