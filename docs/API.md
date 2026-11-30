# Referencia de la API · Librería Magna

API HTTP/JSON servida por el mismo proceso Express que entrega el frontend
(`http://localhost:3000` por defecto). La autenticación de las rutas de negocio
se basa en la cookie de sesión `lm.sid`; la única excepción es
`GET /api/metrics`, que además acepta un token compartido (`METRICS_TOKEN`) para
Prometheus.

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
| `503` | Google OAuth no configurado, o readiness sin PostgreSQL disponible. |

### Paginación

Los listados (`GET /api/books`, `GET /api/books/search`, `GET /api/wishlist`,
`GET /api/users`) responden:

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
- En libros, `q` y su alias `search` son equivalentes; el panel de
  administración usa `search`. `scope=all` (solo admin) pagina el catálogo de
  todos los usuarios.
- Por compatibilidad transitoria, `GET /api/books` y `/api/books/search`
  agregan `books` con la misma página, y `GET /api/users` agrega `users`.
  Esos alias contienen **solo la página actual**. El frontend debe migrar a
  `data` + `meta`.
- `?all=true` quedó **en desuso**: se acepta como alias de `scope=all`, pero ya
  no desactiva la paginación y la respuesta incluye las cabeceras
  `Deprecation: true` y `Warning: 299 "..."`.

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
| Libro | `cover_url` | URL `http(s)` heredada, ruta local que empiece con `/` (por ejemplo la que devuelve una portada subida) o cadena vacía; máximo 500. |
| Libro | `cover_path` | Solo interno: ruta relativa de la portada subida; nunca se acepta ni se expone por la API. |
| Portada | archivo | PNG, JPEG o WebP de hasta 2 MB; el tipo se decide por magic bytes. |
| Libro | `pages_total` | entero `> 0` o `null` (opcional). |
| Libro | `pages_read` | entero `>= 0`; por defecto `0`; no puede superar `pages_total` si ambos vienen. |
| Libro | `started_at` | fecha `AAAA-MM-DD` o `null` (opcional). |
| Libro | `finished_at` | fecha `AAAA-MM-DD` o `null`; requiere `started_at` y no puede ser anterior. |
| Importación | body | arreglo JSON de hasta 100 libros, cada uno con las reglas de `POST /api/books`. |

Catálogo de `genre`: `General`, `Ficción`, `No ficción`, `Fantasía`,
`Ciencia ficción`, `Romance`, `Terror`, `Misterio`, `Historia`, `Filosofía`,
`Ensayo`, `Biografía`, `Ciencia`, `Tecnología`, `Autoayuda`, `Poesía`,
`Cómic`, `Otro`.

En actualizaciones de libro todos los campos son opcionales, pero el body debe
incluir al menos uno. Los campos no enviados conservan su valor. Enviar `null`
en `pages_total`, `started_at` o `finished_at` limpia el dato.

El porcentaje de progreso es un **campo calculado** que la API agrega a cada
libro: `progress_percent` es un entero de 0 a 100
(`round(pages_read / pages_total * 100)`) o `null` si no hay `pages_total`. No
se guarda en la base ni reemplaza a ningún campo existente. Las fechas viajan
como `AAAA-MM-DD`. **Completar `finished_at` no cambia `status`
automáticamente**: el paso a `leido` se hace a mano con el campo `status`, para
no reescribir la máquina de estados actual.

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
| 13 | `GET` | `/api/books/export` | Sesión |
| 14 | `POST` | `/api/books/import` | Sesión |
| 15 | `GET` | `/api/books/:id` | Sesión + propietario o admin |
| 16 | `POST` | `/api/books` | Sesión |
| 17 | `PUT` | `/api/books/:id` | Sesión + propietario o admin |
| 18 | `DELETE` | `/api/books/:id` | Sesión + propietario o admin |
| 19 | `GET` | `/api/books/:id/cover` | Sesión + propietario o admin |
| 20 | `POST` | `/api/books/:id/cover` | Sesión + propietario o admin |
| 21 | `DELETE` | `/api/books/:id/cover` | Sesión + propietario o admin |
| 22 | `GET` | `/api/wishlist` | Sesión |
| 23 | `POST` | `/api/wishlist` | Sesión |
| 24 | `PUT` | `/api/wishlist/:id` | Sesión + propietario |
| 25 | `DELETE` | `/api/wishlist/:id` | Sesión + propietario |
| 26 | `GET` | `/api/users` | Admin |
| 27 | `PUT` | `/api/users/:id/role` | Admin |
| 28 | `DELETE` | `/api/users/:id` | Admin |
| 29 | `GET` | `/api/ready` | Pública |
| 30 | `GET` | `/api/metrics` | Admin o `METRICS_TOKEN` |

Además de esas rutas de negocio, el proceso expone `GET /api/csrf-token`,
`GET /api/docs` (Swagger UI) y `GET /api/docs.json`. La referencia interactiva
está en [OPENAPI.md](OPENAPI.md).

---

## 1. Salud y operación

### `GET /api/health`

Comprueba que Express responde. No consulta PostgreSQL.

**200**

```json
{ "status": "ok" }
```

### `GET /api/ready`

Readiness probe: ejecuta `SELECT 1` contra PostgreSQL. No exige sesión ni CSRF y
está pensado para orquestadores que esperan a que la dependencia esté lista. El
proceso sigue vivo aunque falle, por lo que no reemplaza a `/api/health`.

**200** — proceso y base disponibles:

```json
{ "status": "ready", "database": "up" }
```

**503** — PostgreSQL no respondió; el proceso no está listo para recibir tráfico:

```json
{ "status": "not_ready", "database": "down" }
```

### `GET /api/metrics`

Expone contadores, histogramas y gauges en formato de texto Prometheus
(`Content-Type: text/plain; version=0.0.4; charset=utf-8`,
`Cache-Control: no-store`). Requiere una sesión con rol `admin` —revalidado en
PostgreSQL en cada petición, así que una degradación rige de inmediato— o, si
`METRICS_TOKEN` está configurado, el token compartido en
`Authorization: Bearer <token>` o en la cabecera `x-metrics-token`. El token se
compara en tiempo constante.

- **200** — métricas en texto plano, listas para Prometheus.
- **401** — no hay sesión ni token válido (`Debes iniciar sesión para acceder`).
- **403** — hay sesión, pero no es de administrador (`Acceso solo para administradores`).
- **429** — límite global de peticiones.

```text
# HELP http_requests_total Peticiones HTTP por método, ruta y estado.
# TYPE http_requests_total counter
http_requests_total{method="GET",route="/api/health",status="200"} 1
```

El despliegue, los nombres de las métricas y el scraping se detallan en
[OPERACION.md](OPERACION.md) y [RENDIMIENTO.md](RENDIMIENTO.md).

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

Listado paginado del usuario autenticado. Un administrador puede pedir el
catálogo de todos los usuarios con `?scope=all`; la paginación, la búsqueda y
el filtro se aplican igual sobre ese alcance.

**Query**

| Parámetro | Tipo | Por defecto | Regla |
| --- | --- | --- | --- |
| `page` | entero | `1` | `>= 1`. |
| `limit` | entero | `20` | entre `1` y `100`. |
| `q` | string | — | máximo 100; busca en título y autor sin distinguir mayúsculas. |
| `search` | string | — | alias de `q` (lo usa el panel de administración). |
| `status` | enum | — | `por_leer`, `leyendo`, `leido`, `abandonado`. |
| `sort` | enum | `updated_at` | `updated_at`, `title`, `author`, `rating`. |
| `order` | enum | `desc` | `asc`, `desc`. |
| `scope` | enum | `mine` | `mine` (propios) o `all` (todos; solo se honra para admin). |
| `all` | `true`/`false` | — | **En desuso.** Alias de `scope=all`; ya no quita la paginación. |

La búsqueda escapa `%`, `_` y `\`, por lo que `q`/`search` se interpreta
literalmente. El orden se resuelve con una lista blanca de columnas; un `sort`
desconocido responde `400`.

`all=true` responde con `Deprecation: true` y una cabecera `Warning` que invita
a migrar a `scope=all`. Para un usuario que no es admin, tanto `scope=all` como
`all=true` se ignoran: solo ve sus libros.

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
      "pages_total": 496,
      "pages_read": 128,
      "started_at": "2026-01-10",
      "finished_at": null,
      "progress_percent": 26,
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
con `q` (o su alias `search`); acepta `page`, `limit`, `status`, `sort`,
`order` y `scope`.

Si `q` falta o queda vacío, responde una lista vacía con `meta.total = 0`
(comportamiento previo).

**200** — misma forma que `GET /api/books`. **Errores:** `400` por query
inválida, `401` sin sesión.

---

### `GET /api/books/stats`

Resumen de lectura del usuario autenticado, calculado en una sola consulta.
Además del resumen histórico por estado, incluye `temporal` con los agregados
por `finished_at`: terminados por año y por mes, páginas leídas, promedio de
valoración por género, comparación con el año anterior y racha de actividad.

**200**

```json
{
  "stats": {
    "totalBooks": 30,
    "byStatus": {
      "por_leer": 12,
      "leyendo": 5,
      "leido": 10,
      "abandonado": 3
    },
    "averageRating": 4.2,
    "topGenres": [
      { "genre": "Ficción", "count": 8 },
      { "genre": "Historia", "count": 5 }
    ],
    "recentCompleted": [
      {
        "id": 7,
        "title": "Cien años de soledad",
        "author": "Gabriel García Márquez",
        "genre": "Ficción",
        "rating": 5,
        "status": "leido",
        "cover_url": "",
        "updated_at": "2026-01-20T18:30:00.000Z"
      }
    ],
    "temporal": {
      "currentYear": 2026,
      "previousYear": 2025,
      "completedByYear": [
        { "year": 2026, "count": 4 },
        { "year": 2025, "count": 2 }
      ],
      "completedByMonth": [
        { "month": 1, "count": 1 },
        { "month": 3, "count": 2 },
        { "month": 7, "count": 1 }
      ],
      "pagesRead": {
        "total": 3200,
        "thisYear": 900,
        "lastYear": 400,
        "byYear": [
          { "year": 2026, "pages": 900 },
          { "year": 2025, "pages": 400 }
        ]
      },
      "averageRatingByGenre": [
        { "genre": "Ficción", "averageRating": 4.5, "count": 4 },
        { "genre": "Historia", "averageRating": 3.8, "count": 2 }
      ],
      "yearComparison": {
        "currentYear": 2026,
        "previousYear": 2025,
        "completedThisYear": 4,
        "completedLastYear": 2,
        "delta": 2
      },
      "readingStreakDays": 5
    }
  }
}
```

- `totalBooks` cuenta todos los libros del usuario.
- `byStatus` incluye siempre las cuatro claves, con `0` cuando no hay libros.
- `averageRating` es un número con un decimal; `0` si no hay calificaciones
  mayores que cero.
- `topGenres` devuelve hasta cinco géneros ordenados por cantidad descendente.
- `recentCompleted` devuelve hasta cinco libros con estado `leido`, del más
  reciente al más antiguo.
- `temporal` agrupa por `finished_at`. Un libro cuenta como **terminado** cuando
  tiene fecha de fin, aunque su `status` siga en `leyendo`: el estado es manual
  y la fecha es la marca real del progreso.
- `completedByYear` y `pagesRead.byYear` listan solo años con terminados, de más
  reciente a más antiguo. `completedByMonth` cubre el año en curso y solo
  incluye meses con terminados.
- `pagesRead.total` suma `pages_read` de todos los libros (incluidos los que
  siguen en curso); `thisYear` y `lastYear` suman las páginas de los libros
  terminados en cada año.
- `averageRatingByGenre` ordena por promedio descendente y luego por cantidad;
  incluye solo libros con `rating > 0`.
- `yearComparison.delta` es `completedThisYear - completedLastYear`.
- `readingStreakDays` cuenta días consecutivos con un libro terminado o una
  marca de progreso (`pages_read > 0`). Si hoy no hay actividad, la racha sigue
  viva cuando ayer sí la hubo.

**Errores:** `401` sin sesión.

---

### `GET /api/books/export`

Descarga **todos** los libros del usuario autenticado (sin paginar) en JSON o
CSV.

**Query**

| Parámetro | Tipo | Por defecto | Regla |
| --- | --- | --- | --- |
| `format` | enum | `json` | `json` o `csv`. |

**200 — JSON** (`Content-Disposition: attachment; filename="libros-magna.json"`)

```json
{
  "books": [
    {
      "id": 7,
      "title": "Cien años de soledad",
      "author": "Gabriel García Márquez",
      "genre": "Ficción",
      "status": "leyendo",
      "rating": 4,
      "notes": "",
      "cover_url": "",
      "pages_total": 496,
      "pages_read": 128,
      "started_at": "2026-01-10",
      "finished_at": null,
      "progress_percent": 26,
      "created_at": "2026-01-15T12:00:00.000Z",
      "updated_at": "2026-01-15T12:00:00.000Z"
    }
  ]
}
```

**200 — CSV** (`Content-Type: text/csv; charset=utf-8`,
`Content-Disposition: attachment; filename="libros-magna.csv"`)

La cabecera es
`id,title,author,genre,status,rating,notes,cover_url,created_at,updated_at`.
Cada celda se entrecomilla si contiene coma, comilla o salto de línea, y las
comillas internas se duplican. Para evitar **CSV injection**, todo valor que
empiece con `=`, `+`, `-`, `@`, tabulador o retorno de carro se exporta con un
apóstrofo delante (`'=SUM(...)`).

**Errores:** `400` si `format` no es válido, `401` sin sesión.

> La exportación CSV conserva a propósito sus columnas históricas
> (`id,title,author,genre,status,rating,notes,cover_url,created_at,updated_at`).
> El JSON incluye además `pages_total`, `pages_read`, `started_at`,
> `finished_at` y `progress_percent`. El progreso no reemplaza ni renombra
> ningún campo existente.

---

### `POST /api/books/import`

Importa un lote de libros para el usuario de la sesión. El cuerpo es un
**arreglo JSON** de hasta 100 elementos; cada elemento acepta los mismos campos
y reglas que `POST /api/books` (los valores por defecto también se aplican).
Los campos desconocidos, incluido `user_id`, se descartan.

**Body**

```json
[
  {
    "title": "Dune",
    "author": "Frank Herbert",
    "genre": "Ciencia ficción",
    "status": "leido",
    "rating": 5
  },
  { "title": "Rayuela", "author": "Julio Cortázar" }
]
```

**201**

```json
{
  "importedCount": 2,
  "books": [
    { "id": 8, "user_id": 2, "title": "Dune", "...": "..." },
    { "id": 9, "user_id": 2, "title": "Rayuela", "...": "..." }
  ]
}
```

La inserción completa ocurre dentro de una única transacción
(`BEGIN`/`COMMIT`); si una fila falla, se ejecuta `ROLLBACK` y no queda ninguna
parcialidad. La validación de todo el lote ocurre antes de abrir la
transacción.

**Errores:** `400` por validación (incluye más de 100 libros, un elemento
inválido o un cuerpo que no es arreglo), `401` sin sesión, `403` sin token CSRF.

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
    "pages_total": 496,
    "pages_read": 128,
    "started_at": "2026-01-10",
    "finished_at": null,
    "progress_percent": 26,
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
| `pages_total` | entero | No | `> 0`; `null` si no se conoce. |
| `pages_read` | entero | No | `>= 0`; por defecto `0`; `<= pages_total` si ambos vienen. |
| `started_at` | fecha | No | `AAAA-MM-DD`; `null` si no se registró. |
| `finished_at` | fecha | No | `AAAA-MM-DD`; requiere `started_at` y no puede ser anterior. |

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

## 4. Portadas locales

La portada de un libro se sube como archivo local, no como URL externa: la CSP
solo permite imágenes del propio origen (`img-src 'self' data:`). El servidor
valida el contenido por **magic bytes** (PNG, JPEG o WebP), impone un máximo de
**2 MB** y guarda el archivo en el directorio de datos del backend
(`COVERS_DIR`, por defecto `backend/data/covers`) con la ruta
`<userId>/<bookId>.<ext>`, fuera de `frontend/`. En la tabla `books` solo queda
la ruta relativa (`cover_path`), que no se expone por la API; cuando existe, las
respuestas publican en `cover_url` el endpoint `/api/books/:id/cover`.

Todas las rutas exigen sesión y comprueban la propiedad del libro. Un libro
ajeno responde `404`, igual que uno inexistente, para no filtrar su existencia.

### `POST /api/books/:id/cover`

Sube o reemplaza la portada. El cuerpo es la **imagen cruda** (no multipart);
el `Content-Type` debe ser `image/png`, `image/jpeg` o `image/webp`, aunque el
tipo real se decide por los bytes. Reemplazar una portada borra el archivo
anterior, incluso si cambia la extensión. Requiere token CSRF.

```powershell
curl.exe -X POST http://localhost:3000/api/books/7/cover `
  -H "Content-Type: image/png" `
  --cookie "lm.sid=<sesión>" -H "x-csrf-token: <token>" `
  --data-binary "@portada.png"
```

**200**

```json
{
  "message": "Portada actualizada",
  "book": { "id": 7, "title": "Cien años de soledad", "cover_url": "/api/books/7/cover", "...": "..." },
  "cover": { "url": "/api/books/7/cover", "mime": "image/png", "bytes": 87321 }
}
```

**Errores:** `400` si falta el cuerpo o no es binario, `401` sin sesión, `403`
sin token CSRF, `404` si el libro no existe o es ajeno, `413` si supera los
2 MB, `415` si el contenido no tiene la firma de PNG, JPEG o WebP.

### `GET /api/books/:id/cover`

Sirve el archivo con el `Content-Type` detectado al guardarlo. La respuesta es
privada y revalidable:

- `Cache-Control: private, max-age=0, must-revalidate`
- `ETag` débil basado en tamaño y fecha del archivo
- `Content-Disposition: inline; filename="portada.<ext>"`

Si el cliente envía `If-None-Match` con el ETag vigente, responde `304` sin
cuerpo.

**200** — bytes de la imagen.

**Errores:** `400` si `id` no es válido, `401` sin sesión, `404` si el libro no
existe, es ajeno o no tiene portada.

### `DELETE /api/books/:id/cover`

Limpia `cover_path` y borra el archivo del disco. Es idempotente: si el libro
existe pero no tenía portada, también responde `204`. Requiere token CSRF.

**204** (sin cuerpo)

**Errores:** `400` si `id` no es válido, `401` sin sesión, `403` sin token CSRF,
`404` si el libro no existe o es ajeno.

---

## 5. Lista de deseos

Separa los libros que se quieren comprar del catálogo de libros que ya se
tienen. Todas las rutas exigen sesión y trabajan solo con los ítems del usuario
autenticado; un ítem ajeno responde `404` (no `403`). La prioridad va de `1`
(más alta) a `5` (más baja).

### `GET /api/wishlist`

**Query**

| Parámetro | Tipo | Por defecto | Regla |
| --- | --- | --- | --- |
| `page` | entero | `1` | `>= 1`. |
| `limit` | entero | `20` | entre `1` y `100`. |
| `q` | string | — | máximo 100; busca en título y autor. |
| `bought` | boolean | — | `false` pendientes; `true` comprados. |
| `sort` | enum | `priority` | `priority`, `created_at`, `title`, `author`, `price`. |
| `order` | enum | `asc` | `asc` o `desc`. |

**200**

```json
{
  "data": [
    {
      "id": 12,
      "user_id": 2,
      "title": "El nombre del mundo es Bosque",
      "author": "Ursula K. Le Guin",
      "genre": "Ciencia ficción",
      "priority": 1,
      "price": 18990,
      "notes": "Edición de bolsillo.",
      "book_id": null,
      "created_at": "2026-02-10T12:00:00.000Z",
      "bought_at": null
    }
  ],
  "meta": { "page": 1, "limit": 20, "total": 1, "totalPages": 1 }
}
```

**Errores:** `400` por query inválida, `401` sin sesión.

---

### `POST /api/wishlist`

**Body**

| Campo | Tipo | Obligatorio | Regla |
| --- | --- | --- | --- |
| `title` | string | Sí | 1 a 300. |
| `author` | string | No | Máximo 255; por defecto `""`. |
| `genre` | string | No | Catálogo `GENEROS`; `null` si no se indica. |
| `priority` | entero | No | 1 a 5; por defecto `3`. |
| `price` | número | No | `>= 0`; hasta 99 999 999,99. |
| `notes` | string | No | Máximo 2000; por defecto `""`. |
| `book_id` | entero | No | Debe ser un libro del mismo usuario. |

**201**

```json
{
  "message": "Ítem agregado a la lista de deseos",
  "item": { "id": 12, "title": "El nombre del mundo es Bosque", "...": "..." }
}
```

**Errores:** `400` por validación o `book_id` ajeno, `401` sin sesión.

---

### `PUT /api/wishlist/:id`

Actualización parcial; exige al menos un campo. Para marcar comprado se envía
`bought_at` con una fecha ISO 8601 y para reabrir el ítem, `bought_at: null`.
Un ítem inexistente o ajeno responde `404`.

**200**

```json
{
  "message": "Ítem actualizado",
  "item": { "id": 12, "bought_at": "2026-02-15T18:30:00.000Z", "...": "..." }
}
```

**Errores:** `400` por validación, `401` sin sesión, `404` si no existe o no es
propio.

---

### `DELETE /api/wishlist/:id`

**204** (sin cuerpo)

**Errores:** `400` si `id` no es válido, `401` sin sesión, `404` si no existe o
no es propio.

---

## 6. Administración de usuarios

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

## 7. Compatibilidad y evolución del contrato

1. **Listados paginados.** `GET /api/books` y `GET /api/books/search` devuelven
   `{ data, meta }`; `GET /api/users` también. Los alias `books` y `users` se
   mantienen temporalmente con la página actual, pero no deben usarse para
   calcular totales: el total autoritativo está en `meta.total`. El panel de
   administración migró de `?all=true` a `scope=all` con `page`, `limit`,
   `search` y `status`; `all=true` queda como alias en desuso y siempre pagina.
2. **Recursos ajenos.** Leer, editar o borrar el libro de otro usuario responde
   `404`, no `403`, para no revelar su existencia.
3. **Registro más estricto.** `password` exige mínimo 8, una letra y un número;
   `name` exige mínimo 2. Los errores llegan con `detalles` por campo.
4. **Género controlado.** `genre` debe pertenecer al catálogo de la interfaz.
5. **Errores homogéneos.** Los errores esperados siempre tienen `error`; los de
   validación agregan `detalles: [{ campo, mensaje }]` y un `requestId`.
6. **Perfil.** `PUT /api/auth/profile` permite cambiar `name` y `avatar_url`;
   `role` y `email` no se modifican por esta vía.
7. **Estadísticas.** `GET /api/books/stats` devuelve `totalBooks`, `byStatus`,
   `averageRating`, `topGenres`, `recentCompleted` y `temporal`; el cálculo se
   hace en una sola consulta. `temporal` agrega por `finished_at` (años, meses,
   páginas, valoración por género, comparación interanual y racha). El frontend
   del dashboard y del perfil usa esas claves para las estadísticas del año.
8. **Exportación e importación.** `GET /api/books/export` y
   `POST /api/books/import` son aditivos: no cambian el contrato del CRUD. La
   importación está limitada a 100 libros por solicitud y es transaccional.
9. **Operación.** `GET /api/ready` y `GET /api/metrics` son endpoints aditivos
   para orquestadores y Prometheus. `/api/ready` no exige sesión; `/api/metrics`
   exige rol `admin` o el token `METRICS_TOKEN`. No alteran el contrato de las
   rutas de negocio.
