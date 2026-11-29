# Referencia de la API · Librería Magna

API HTTP/JSON servida por el mismo proceso Express que entrega el frontend
(`http://localhost:3000` por defecto). La autenticación se basa en la cookie de
sesión `lm.sid`; no hay tokens ni cabecera `Authorization`.

> Esta referencia describe la API real: entrada validada con zod, respuestas
> paginadas, permisos por propietario y errores homogéneos. La especificación
> OpenAPI equivalente está en [openapi.yaml](openapi.yaml) y se puede explorar en
> `/api/docs` (ver [OPENAPI.md](OPENAPI.md)).

## Convenciones

- Todas las rutas de datos empiezan con `/api`.
- Los cuerpos de petición son JSON (`Content-Type: application/json`).
- La sesión se envía automáticamente desde el navegador con
  `credentials: 'include'` (el proyecto usa el mismo origen).
- Los identificadores son enteros `SERIAL`; los `TIMESTAMP` viajan como cadenas
  ISO 8601.
- Los parámetros de query se validan y coercen: `page=2` llega al controlador
  como número `2`. Un parámetro vacío (`?page=`) equivale a no enviarlo.
- Los campos de body desconocidos se descartan (no se reenvían a la base).
- La forma de error es:

```json
{
  "error": "Datos inválidos",
  "detalles": [
    { "campo": "page", "mensaje": "page debe ser mayor o igual a 1" }
  ]
}
```

`detalles` solo aparece en errores de validación. La cabecera `X-Request-Id`
viaja en todas las respuestas; los errores que pasan por el manejador central o
por los helpers de los controladores incluyen ese mismo valor como `requestId`.
Las guardas `requireAuth`/`requireAdmin` responden solo `{ error }`.

- Las peticiones mutantes (`POST`, `PUT`, `PATCH`, `DELETE`) requieren el token
  CSRF en la cabecera `x-csrf-token`. Se obtiene con `GET /api/csrf-token`; el
  detalle del flujo está en [OPERACION.md](OPERACION.md#5-csrf).

### Códigos de estado

| Código | Uso |
| --- | --- |
| `200` | Operación correcta con cuerpo JSON. |
| `201` | Recurso creado: registro o alta de libro. |
| `302` | Redirección del flujo OAuth de Google. |
| `400` | Datos inválidos, id no numérico o acción no permitida (por ejemplo, borrar el propio usuario). |
| `401` | Falta sesión o credenciales incorrectas. |
| `403` | Hay sesión, pero el rol no alcanza (rutas de administración). |
| `404` | El recurso no existe **o no pertenece al usuario**. |
| `409` | Conflicto: email ya registrado. |
| `500` | Error no controlado. En producción el mensaje se oculta. |
| `503` | Google OAuth no configurado. |

### Paginación

Los listados (`GET /api/books`, `GET /api/books/search`, `GET /api/users`)
responden:

```json
{
  "data": [ ... ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 42,
    "totalPages": 3
  }
}
```

Reglas:

- `page` entero `>= 1`, por defecto `1`.
- `limit` entero entre `1` y `100`, por defecto `20`.
- `total` es la cantidad de filas que cumplen los filtros (no la de la página).
- `totalPages` es `ceil(total / limit)`; si no hay filas es `0`.
- Una página posterior a la última devuelve `data: []` y el `meta` real.
- Por compatibilidad transitoria, `GET /api/books` y `/api/books/search`
  agregan `books` con la misma página, y `GET /api/users` agrega `users`.
  Esos alias contienen **solo la página actual**. El frontend debe migrar a
  `data` + `meta`.

### Límites de validación

| Operación | Campo | Regla |
| --- | --- | --- |
| Registro | `name` | texto de 2 a 120 caracteres (se recorta). |
| Registro | `email` | formato de email, máximo 254; se guarda en minúsculas. |
| Registro | `password` | 8 a 72 caracteres, al menos una letra y un número. |
| Registro | `confirmPassword` | opcional; si viene, debe ser igual a `password`. |
| Login | `email` | obligatorio y con formato válido. |
| Login | `password` | obligatorio, no vacío. |
| Perfil | `name` | 2 a 120 caracteres. |
| Perfil | `avatar_url` | URL `http(s)` o cadena vacía; máximo 500. |
| Libro | `title` | 1 a 300 caracteres (se recorta). |
| Libro | `author` | 1 a 200 caracteres (se recorta). |
| Libro | `genre` | uno del catálogo de la interfaz (ver abajo). |
| Libro | `status` | `por_leer`, `leyendo`, `leido` o `abandonado`. |
| Libro | `rating` | entero de 0 a 5; `0` significa sin calificar. |
| Libro | `notes` | máximo 2000 caracteres. |
| Libro | `cover_url` | URL `http(s)` o cadena vacía; máximo 500. |

Catálogo de `genre`: `General`, `Ficción`, `No ficción`, `Fantasía`,
`Ciencia ficción`, `Romance`, `Terror`, `Misterio`, `Historia`, `Biografía`,
`Ciencia`, `Tecnología`, `Autoayuda`, `Poesía`, `Cómic`, `Otro`.

En actualizaciones de libro todos los campos son opcionales, pero el body debe
incluir al menos uno. Los campos no enviados conservan su valor.

---

## Resumen de rutas

| # | Método | Ruta | Autenticación |
| --- | --- | --- | --- |
| 1 | `GET` | `/api/health` | Pública |
| 2 | `POST` | `/api/auth/register` | Pública |
| 3 | `POST` | `/api/auth/login` | Pública |
| 4 | `POST` | `/api/auth/logout` | Pública |
| 5 | `GET` | `/api/auth/me` | Sesión (401 sin ella) |
| 6 | `PUT` | `/api/auth/profile` | Sesión |
| 7 | `GET` | `/api/auth/google/status` | Pública |
| 8 | `GET` | `/api/auth/google` | Pública |
| 9 | `GET` | `/api/auth/google/callback` | Pública (retorno de Google) |
| 10 | `GET` | `/api/books` | Sesión |
| 11 | `GET` | `/api/books/search` | Sesión |
| 12 | `GET` | `/api/books/stats` | Sesión |
| 13 | `GET` | `/api/books/:id` | Sesión + propietario o admin |
| 14 | `POST` | `/api/books` | Sesión |
| 15 | `PUT` | `/api/books/:id` | Sesión + propietario o admin |
| 16 | `DELETE` | `/api/books/:id` | Sesión + propietario o admin |
| 17 | `GET` | `/api/users` | Admin |
| 18 | `PUT` | `/api/users/:id/role` | Admin |
| 19 | `DELETE` | `/api/users/:id` | Admin |

Además de esas rutas de negocio, el proceso expone `GET /api/csrf-token`,
`GET /api/docs` (Swagger UI) y `GET /api/docs.json`. La referencia interactiva
está en [OPENAPI.md](OPENAPI.md).

---

## 1. Salud

### `GET /api/health`

Comprueba que Express responde. No consulta PostgreSQL.

**200**

```json
{ "status": "ok" }
```

---

## 2. Autenticación

### `POST /api/auth/register`

Crea un usuario con rol `user`, guarda el hash bcrypt, inicia sesión y devuelve
el usuario sin contraseña.

**Body**

| Campo | Tipo | Obligatorio | Regla |
| --- | --- | --- | --- |
| `name` | string | Sí | 2 a 120 caracteres. |
| `email` | string | Sí | Email válido, máximo 254. |
| `password` | string | Sí | 8 a 72, con letra y número. |
| `confirmPassword` | string | No | Debe coincidir con `password`. |

**201**

```json
{
  "message": "Usuario registrado exitosamente",
  "user": { "id": 2, "name": "Ana Lectora", "email": "ana@example.com", "role": "user" }
}
```

**Errores**

- `400` con `error: "Datos inválidos"` y `detalles` si falla alguna regla.
- `409` con `error: "Ese correo ya está registrado"` si el email existe.

---

### `POST /api/auth/login`

**Body**

| Campo | Tipo | Obligatorio |
| --- | --- | --- |
| `email` | string | Sí |
| `password` | string | Sí |

**200**

```json
{
  "message": "Sesión iniciada",
  "user": { "id": 2, "name": "Ana Lectora", "email": "ana@example.com", "role": "user" }
}
```

**Errores**

- `400` si falta un campo o el email no tiene formato válido.
- `401` con `error: "Correo o contraseña incorrectos"` (mismo mensaje para
  correo inexistente y contraseña incorrecta).

---

### `POST /api/auth/logout`

Destruye la sesión y limpia la cookie `lm.sid`.

**200**

```json
{ "message": "Sesión cerrada" }
```

---

### `GET /api/auth/me`

Devuelve el usuario guardado en la sesión.

**200**

```json
{ "user": { "id": 2, "name": "Ana Lectora", "email": "ana@example.com", "role": "user" } }
```

**401** si no hay sesión activa.

---

### `PUT /api/auth/profile`

Actualiza el perfil del usuario autenticado. Es la única operación que acepta
estos campos; `role` y `email` no se pueden cambiar desde aquí.

**Body** (al menos un campo)

| Campo | Tipo | Regla |
| --- | --- | --- |
| `name` | string | 2 a 120 caracteres. |
| `avatar_url` | string | URL `http(s)` o vacía, máximo 500. |

**200**

```json
{
  "message": "Perfil actualizado",
  "user": {
    "id": 2,
    "name": "Ana Actualizada",
    "email": "ana@example.com",
    "role": "user",
    "avatar_url": ""
  }
}
```

La sesión se refresca con el nuevo nombre. **Errores:** `400` por validación,
`401` sin sesión.

---

### Google OAuth

- `GET /api/auth/google/status` → `{ "configured": true|false }`.
- `GET /api/auth/google` inicia el flujo; `503` si faltan credenciales.
- `GET /api/auth/google/callback` completa el flujo y redirige a
  `/dashboard.html` (o a `/login.html?error=google` si falla).

---

## 3. Libros

### `GET /api/books`

Listado paginado del usuario autenticado. Un administrador puede pedir todos
los libros con `?all=true` (compatibilidad con el panel anterior).

**Query**

| Parámetro | Tipo | Por defecto | Regla |
| --- | --- | --- | --- |
| `page` | entero | `1` | `>= 1`. |
| `limit` | entero | `20` | entre `1` y `100`. |
| `q` | string | — | máximo 100; busca en título y autor sin distinguir mayúsculas. |
| `status` | enum | — | `por_leer`, `leyendo`, `leido`, `abandonado`. |
| `sort` | enum | `updated_at` | `updated_at`, `title`, `author`, `rating`. |
| `order` | enum | `desc` | `asc`, `desc`. |
| `all` | `true`/`false` | — | Solo admin. `true` devuelve la lista completa sin paginar. |

La búsqueda escapa `%`, `_` y `\`, por lo que `q` se interpreta literalmente.
El orden se resuelve con una lista blanca de columnas; un `sort` desconocido
responde `400`.

**200**

```json
{
  "data": [
    {
      "id": 7,
      "user_id": 2,
      "title": "Cien años de soledad",
      "author": "Gabriel García Márquez",
      "genre": "Ficción",
      "status": "leyendo",
      "rating": 4,
      "notes": "",
      "cover_url": "",
      "created_at": "2026-01-15T12:00:00.000Z",
      "updated_at": "2026-01-15T12:00:00.000Z",
      "owner_name": "Ana Lectora"
    }
  ],
  "meta": { "page": 1, "limit": 20, "total": 1, "totalPages": 1 },
  "books": [ ... misma página, alias de compatibilidad ... ]
}
```

**Errores:** `400` por query inválida, `401` sin sesión.

---

### `GET /api/books/search`

Búsqueda paginada por título o autor. Es el mismo listado de `GET /api/books`
con `q`; acepta `page`, `limit`, `status`, `sort` y `order`.

Si `q` falta o queda vacío, responde una lista vacía con `meta.total = 0`
(comportamiento previo).

**200** — misma forma que `GET /api/books`. **Errores:** `400` por query
inválida, `401` sin sesión.

---

### `GET /api/books/stats`

Resumen del usuario autenticado, calculado en una sola consulta.

**200**

```json
{
  "stats": {
    "total": 30,
    "leidos": 10,
    "leyendo": 5,
    "por_leer": 12,
    "abandonados": 3,
    "promedio_rating": "4.2"
  }
}
```

`abandonados` es aditivo. `promedio_rating` es un string con un decimal, como
en la versión anterior. **Errores:** `401` sin sesión.

---

### `GET /api/books/:id`

Devuelve un libro si pertenece al usuario o si quien consulta es administrador.
Si no existe **o es de otro usuario**, responde `404` para no filtrar su
existencia.

**200**

```json
{
  "book": {
    "id": 7,
    "user_id": 2,
    "title": "Cien años de soledad",
    "author": "Gabriel García Márquez",
    "genre": "Ficción",
    "status": "leyendo",
    "rating": 4,
    "notes": "",
    "cover_url": "",
    "created_at": "2026-01-15T12:00:00.000Z",
    "updated_at": "2026-01-15T12:00:00.000Z",
    "owner_name": "Ana Lectora"
  }
}
```

**Errores:** `400` si `id` no es un entero positivo, `401` sin sesión, `404` si
no existe o no es propio.

---

### `POST /api/books`

Crea un libro para el usuario de la sesión. `user_id` se toma siempre de la
sesión; si el body lo incluye, se descarta.

**Body**

| Campo | Tipo | Obligatorio | Regla |
| --- | --- | --- | --- |
| `title` | string | Sí | 1 a 300. |
| `author` | string | Sí | 1 a 200. |
| `genre` | string | No | Catálogo; por defecto `General`. |
| `status` | string | No | Por defecto `por_leer`. |
| `rating` | entero | No | 0 a 5; por defecto `0`. |
| `notes` | string | No | Máximo 2000; por defecto `""`. |
| `cover_url` | string | No | URL `http(s)` o vacía. |

**201**

```json
{
  "message": "Libro agregado",
  "book": { "id": 8, "user_id": 2, "title": "Rayuela", "author": "Julio Cortázar", "...": "..." }
}
```

**Errores:** `400` por validación, `401` sin sesión.

---

### `PUT /api/books/:id`

Actualización parcial. Solo cambia los campos enviados y actualiza
`updated_at`. Requiere ser propietario o admin; si el libro no existe o no es
propio, responde `404`.

**Body:** cualquier subconjunto de los campos de `POST /api/books`; al menos uno.

**200**

```json
{
  "message": "Libro actualizado",
  "book": { "id": 8, "title": "Rayuela", "rating": 5, "...": "..." }
}
```

**Errores:** `400` por validación o body vacío, `401` sin sesión, `404` si no
existe o no es propio.

---

### `DELETE /api/books/:id`

Elimina el libro del usuario o cualquiera si es admin. Si no existe o no es
propio, responde `404`.

**204** (sin cuerpo)

**Errores:** `400` si `id` no es válido, `401` sin sesión, `404` si no existe o
no es propio.

---

## 4. Administración de usuarios

Todas las rutas requieren rol `admin`: `401` sin sesión y `403` con rol
insuficiente.

### `GET /api/users`

**Query**

| Parámetro | Tipo | Por defecto | Regla |
| --- | --- | --- | --- |
| `page` | entero | `1` | `>= 1`. |
| `limit` | entero | `20` | entre `1` y `100`. |
| `q` | string | — | máximo 100; busca en nombre y email. |
| `role` | enum | — | `user`, `admin`, `visitante`. |

**200**

```json
{
  "data": [
    {
      "id": 1,
      "name": "Administrador",
      "email": "admin@example.com",
      "role": "admin",
      "avatar_url": "",
      "created_at": "2026-01-15T12:00:00.000Z"
    }
  ],
  "meta": { "page": 1, "limit": 20, "total": 3, "totalPages": 1 },
  "users": [ ... misma página, alias de compatibilidad ... ]
}
```

**Errores:** `400` por query inválida, `401` sin sesión, `403` sin rol admin.

---

### `PUT /api/users/:id/role`

**Body**

```json
{ "role": "admin" }
```

Valores permitidos: `user`, `admin`, `visitante`.

**200**

```json
{
  "message": "Rol actualizado",
  "user": { "id": 3, "name": "Ana", "email": "ana@example.com", "role": "admin" }
}
```

**Errores:** `400` por id o rol inválido, `401`, `403`, `404` si el usuario no
existe.

---

### `DELETE /api/users/:id`

Elimina un usuario; sus libros se eliminan en cascada. Un admin no puede
eliminarse a sí mismo.

**200**

```json
{ "message": "Usuario eliminado" }
```

**Errores:** `400` si intenta borrarse a sí mismo o el id es inválido, `401`,
`403`, `404` si el usuario no existe.

---

## 5. Compatibilidad y evolución del contrato

1. **Listados paginados.** `GET /api/books` y `GET /api/books/search` devuelven
   `{ data, meta }`; `GET /api/users` también. Los alias `books` y `users` se
   mantienen temporalmente con la página actual, pero no deben usarse para
   calcular totales: el total autoritativo está en `meta.total`.
2. **Recursos ajenos.** Leer, editar o borrar el libro de otro usuario responde
   `404`, no `403`, para no revelar su existencia.
3. **Registro más estricto.** `password` exige mínimo 8, una letra y un número;
   `name` exige mínimo 2. Los errores llegan con `detalles` por campo.
4. **Género controlado.** `genre` debe pertenecer al catálogo de la interfaz.
5. **Errores homogéneos.** Los errores esperados siempre tienen `error`; los de
   validación agregan `detalles: [{ campo, mensaje }]` y un `requestId`.
6. **Perfil.** `PUT /api/auth/profile` permite cambiar `name` y `avatar_url`;
   `role` y `email` no se modifican por esta vía.
7. **Estadísticas.** `GET /api/books/stats` conserva las claves anteriores y
   agrega `abandonados`; el cálculo se hace en una sola consulta.
