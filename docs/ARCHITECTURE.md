# Arquitectura de Librería Magna

Documento de referencia para desarrolladores. Describe la aplicación tal como está
implementada, no como se planea que sea: el backend endurecido, la API documentada
con OpenAPI 3.1 y el frontend estático rediseñado.

Librería Magna es una aplicación web de biblioteca personal: catálogo de libros,
seguimiento del estado de lectura, valoraciones, perfil y panel de administración.
Usa Node.js 22, Express 4, PostgreSQL y un frontend en HTML, CSS y JavaScript sin
framework ni paso de compilación.

## 1. Vista de contexto

```mermaid
flowchart LR
    Lector["Lector<br/>navegador web"]
    Admin["Administrador<br/>navegador web"]
    Sistema["Librería Magna<br/>Node.js 22 + Express 4<br/>frontend estático"]
    PostgreSQL[("PostgreSQL<br/>libreria_pablito")]
    Google["Google OAuth 2.0"]

    Lector -->|"HTTP/HTTPS y cookie lm.sid"| Sistema
    Admin -->|"HTTP/HTTPS, panel admin.html"| Sistema
    Sistema -->|"SQL parametrizado, TCP 5432"| PostgreSQL
    Sistema <-->|"OAuth 2.0 opcional"| Google
```

- **Lector y administrador**: comparten la misma aplicación. El lector gestiona
  únicamente su catálogo; el administrador ve todos los libros y administra
  usuarios y roles desde `frontend/pages/admin.html`.
- **PostgreSQL**: persistencia de datos y de sesiones. La base conserva el nombre
  histórico `libreria_pablito` por compatibilidad, aunque la aplicación se muestre
  como Librería Magna.
- **Google OAuth**: proveedor de identidad opcional. Si faltan las credenciales,
  el acceso local sigue funcionando y el flujo de Google responde `503`.
- **Sin CDNs**: las páginas, las fuentes, los estilos y los scripts se sirven desde
  el mismo origen. La CSP todavía declara orígenes de CDN heredados como deuda
  (ver sección 8), pero el frontend actual no los usa.

## 2. Vista de contenedores

```mermaid
flowchart TB
    subgraph Cliente["Navegador del usuario"]
        Frontend["Frontend estático<br/>9 páginas, CSS y JS vanilla"]
    end

    subgraph Proceso["Proceso Node.js 22"]
        Express["Express 4<br/>backend/app.js"]
        Docs["Swagger UI<br/>/api/docs"]
        Sesion["express-session<br/>connect-pg-simple"]
        Passport["Passport<br/>Google OAuth"]
        Routers["Routers<br/>backend/routes"]
        Controladores["Controladores<br/>backend/controllers"]
        Servicios["Servicios<br/>backend/services"]
        Pool["Pool de pg<br/>backend/config/db.js"]
    end

    PostgreSQL[("PostgreSQL 16<br/>datos + tabla session")]
    Google["Google OAuth 2.0"]

    Frontend -->|"fetch('/api/...') same-origin"| Express
    Express -->|"sendFile y estáticos"| Frontend
    Express --> Docs
    Express --> Sesion
    Express --> Passport
    Sesion --> Pool
    Passport --> Pool
    Express --> Routers
    Routers --> Controladores
    Controladores --> Servicios
    Servicios --> Pool
    Pool -->|"TCP 5432"| PostgreSQL
    Passport <-->|"OAuth 2.0"| Google
```

El proceso Node.js es único: no hay servidor de frontend separado ni workers.
`backend/server.js` valida la configuración, crea un servidor HTTP explícito y
hace `listen(PORT)`; `backend/app.js` exporta la aplicación ya configurada, lo que
permite montarla en pruebas sin abrir el puerto fijo. Docker Compose agrega un
contenedor `app` (Node 22 Alpine, usuario `node`) y un contenedor `db`
(`postgres:16-alpine`) con volumen persistente y healthchecks.

`express-session` persiste en PostgreSQL mediante `connect-pg-simple` en cuanto
hay base configurada, con la tabla `session` creada automáticamente. Solo en
desarrollo o pruebas sin base cae a `MemoryStore`, con un aviso explícito; en
producción el proceso se niega a arrancar sin base configurada.

## 3. Recorrido de una petición

### 3.1 Orden de middlewares en `backend/app.js`

1. Configuración segura: `x-powered-by` desactivado y `trust proxy` según
   `TRUST_PROXY`.
2. `helmet` (CSP, CORP, referrer policy y HSTS en producción), `compression` y
   `cookie-parser`.
3. `pino-http`: asigna `req.log`, `req.id` y la cabecera `X-Request-Id`.
4. Documentación de la API (`/api/docs`, `/api/docs.json`) antes del límite
   global, para que abrir Swagger no consuma cupo.
5. Límite global de 300 peticiones cada 15 minutos por IP.
6. `express.json` y `express.urlencoded` con límite de 100 KB.
7. `express-session` (cookie `lm.sid`) y Passport.
8. `GET /api/csrf-token` y guard CSRF para métodos mutantes.
9. Estáticos `/css`, `/js` y `/assets` con ETag y caché de un día en producción.
10. Rutas `/api`, límites específicos y 404 JSON para `/api/*`.
11. Páginas HTML y 404 JSON final.
12. Manejador central de errores: respeta `err.status`/`err.statusCode`, no filtra
    stack ni mensajes internos de un 5xx en producción y responde
    `{ error, requestId }`.

### 3.2 `POST /api/auth/login`

```mermaid
sequenceDiagram
    autonumber
    actor N as Navegador
    participant E as Express app.js
    participant S as express-session
    participant R as authRoutes
    participant C as authController
    participant V as authService
    participant P as pg Pool
    participant DB as PostgreSQL

    N->>E: POST /api/auth/login + cookie lm.sid + x-csrf-token
    E->>E: helmet, logs, límites y parsers
    E->>S: carga sesión desde lm.sid
    S-->>E: req.session
    E->>E: verifica token CSRF
    E->>R: enruta /api/auth/login
    R->>R: validateBody(login) con zod
    R->>C: login(req, res, next)
    C->>V: findUserByEmail(email)
    V->>P: SELECT * FROM users WHERE email = $1
    P->>DB: sentencia parametrizada
    DB-->>P: fila o conjunto vacío
    P-->>V: result.rows
    V-->>C: user o null
    alt Credenciales incorrectas
        C-->>N: 401 {"error":"Correo o contraseña incorrectos"}
    else Credenciales válidas
        C->>V: validatePassword(password, user.password)
        V->>V: bcrypt.compare
        V-->>C: true
        C->>S: req.session.user = {id, name, email, role}
        C-->>N: 200 {"message":"Sesión iniciada","user"}
        S-->>N: Set-Cookie lm.sid
    end
```

El controlador no toca SQL: `findUserByEmail` devuelve también el hash, que se
compara con `bcrypt.compare` y nunca se incluye en la respuesta. La sesión
personalizada vive en `req.session.user`; la de Passport (`req.session.passport`)
existe en paralelo para el flujo de Google.

### 3.3 `GET /api/books`

```mermaid
sequenceDiagram
    autonumber
    actor N as Navegador
    participant E as Express app.js
    participant A as requireAuth
    participant C as bookController
    participant V as bookService
    participant P as pg Pool
    participant DB as PostgreSQL

    N->>E: GET /api/books?page=1&limit=20&q=...&status=...
    E->>A: carga lm.sid y aplica requireAuth
    alt Sin req.session.user
        A-->>N: 401 {"error":"Debes iniciar sesión para acceder"}
    else Sesión válida
        A->>C: next()
        C->>C: validateQuery(consultaListado) coerciona page, limit, status
        C->>V: getBooks({userId, page, limit, q, status, sort, order})
        V->>P: SELECT COUNT(*) con los mismos filtros
        P->>DB: consulta parametrizada
        DB-->>P: total
        V->>P: SELECT filas con ORDER BY y LIMIT/OFFSET
        P->>DB: consulta parametrizada
        DB-->>P: filas
        V-->>C: { rows, total }
        C-->>N: 200 { data, meta, books }
    end
```

`/search` se declara antes de `/:id` para que `search` y `stats` no se
interpreten como identificadores. La comprobación de propiedad se hace en la
misma sentencia SQL (`WHERE id = $1 AND (es_admin OR user_id = $2)`); si no hay
fila, la respuesta es `404` y nunca `403`, para no revelar la existencia de
recursos ajenos.

## 4. Modelo de datos

El esquema vive en `backend/database/database.sql` y la migración incremental en
`backend/database/migrations/001_indices_y_restricciones.sql`. No hay sistema de
migraciones con versionado: ambas se aplican con `psql`, y la migración es
idempotente.

```mermaid
erDiagram
    users ||--o{ books : "posee"

    users {
        integer id PK "SERIAL"
        varchar(100) name "NOT NULL"
        varchar(150) email UK "NOT NULL, único"
        varchar(255) password "NOT NULL, hash bcrypt"
        varchar(20) role "CHECK user, admin o visitante; default user"
        varchar(500) avatar_url "NOT NULL, default cadena vacía"
        timestamp created_at "NOT NULL, default CURRENT_TIMESTAMP"
    }

    books {
        integer id PK "SERIAL"
        integer user_id FK "NOT NULL, ON DELETE CASCADE"
        varchar(300) title "NOT NULL, 1..300 sin espacios solos"
        varchar(255) author "NOT NULL"
        varchar(100) genre "NOT NULL, default General"
        varchar(30) status "CHECK por_leer, leyendo, leido o abandonado"
        integer rating "NOT NULL, CHECK entre 0 y 5"
        text notes "NOT NULL, default cadena vacía"
        varchar(500) cover_url "NOT NULL, default cadena vacía"
        timestamp created_at "NOT NULL, default CURRENT_TIMESTAMP"
        timestamp updated_at "NOT NULL, default CURRENT_TIMESTAMP"
    }
```

Restricciones e índices relevantes:

| Objeto | Definición | Efecto |
| --- | --- | --- |
| `users.email` | `VARCHAR(150) UNIQUE NOT NULL` + `users_email_lowercase_check` | Impide duplicados y exige minúsculas. |
| `users.role` | `CHECK (role IN ('user','admin','visitante'))` | Solo tres roles válidos; por defecto `user`. |
| `books.user_id` | `REFERENCES users(id) ON DELETE CASCADE` | Al eliminar un usuario se eliminan sus libros. |
| `books.status` | `CHECK` con los cuatro estados | Por defecto `por_leer`. |
| `books.rating` | `CHECK (rating BETWEEN 0 AND 5)` | Entero de 0 a 5; `0` significa «sin calificar». |
| `books_title_length_check` | `char_length(title) BETWEEN 1 AND 300` | Evita títulos vacíos o demasiado largos. |
| `idx_books_user_updated` | `(user_id, updated_at DESC)` | Listado por usuario y borrado en cascada. |
| `idx_books_user_status` | `(user_id, status)` | Filtros por estado y estadísticas. |
| `idx_books_updated_at` | `(updated_at DESC)` | Listado global del panel de administración. |
| `idx_books_title_lower`, `idx_books_author_lower` | `LOWER(...)` | Comparaciones y prefijos. |
| `idx_books_title_trgm`, `idx_books_author_trgm` | GIN `pg_trgm` (si la extensión existe) | Búsqueda `ILIKE '%texto%'`. |

`updated_at` solo cambia cuando lo actualiza explícitamente `bookService.updateBook`;
no hay trigger. Las operaciones de escritura actuales tocan una sola tabla y son
atómicas; si en el futuro se agrega auditoría o una operación multi-tabla, debe
abrirse una transacción explícita. `backend/database/seed_admin.sql` es un residuo
de la versión académica y no forma parte de `npm run seed`; el seed soportado es
`backend/database/seed.js` (idempotente y con credenciales desde `.env`).

Decisiones de la capa de datos:

- Todo el SQL usa placeholders `$n`; `sort` se traduce con una lista blanca
  (`updated_at`, `title`, `author`, `rating`), `order` solo admite `ASC`/`DESC` y
  nunca se interpola entrada del cliente.
- La búsqueda usa `ILIKE ... ESCAPE '\'` y escapa `%`, `_` y `\`, de modo que `q`
  se interpreta literalmente.
- `getBooks` y `getUsers` hacen una consulta de `COUNT(*)` y otra de filas con los
  mismos filtros y valores; `getStats` resuelve total, estados y promedio en una
  sola consulta con `COUNT(*) FILTER (WHERE ...)` y `AVG(...) FILTER (WHERE rating > 0)`.
- Crear, actualizar y borrar un libro son sentencias atómicas; borrar un usuario
  usa `ON DELETE CASCADE`. Para una consistencia estricta entre `COUNT` y página
  podría usarse `REPEATABLE READ READ ONLY`, hoy no es necesario.

## 5. Capas y regla de dependencia

| Directorio | Responsabilidad | Depende de |
| --- | --- | --- |
| `backend/routes` | Declarar método, ruta, autorización y validación; conectar con un controlador. | `controllers`, `middleware`, `schemas` |
| `backend/controllers` | Leer `req`, decidir códigos HTTP y componer la respuesta JSON. No contiene SQL. | `services` |
| `backend/services` | Lógica de negocio y acceso a datos con SQL parametrizado. Único lugar que importa el pool. | `config/db` |
| `backend/schemas` | Esquemas zod de body, query y params, con mensajes en español. | `zod` |
| `backend/middleware` | Seguridad, sesión, CSRF, límites, validación, 404 y errores. | librerías y `config` |
| `backend/config` | Validación de entorno, pool de `pg` y Passport. | librerías externas |
| `backend/lib` | Logger pino, almacén de sesiones y utilidades de infraestructura. | librerías externas |
| `backend/database` | Esquema, migración y datos demo. | PostgreSQL |
| `frontend` | Páginas, estilos y cliente API. No conoce servicios ni base de datos. | API HTTP |

La regla es **routes → controllers → services → config/db**, siempre en una
dirección. Un controlador no importa el pool y un servicio no conoce `req` ni
`res`. `backend/app.js` es el punto de composición.

Excepciones reales: `backend/config/passport.js` consulta el pool directamente en
la estrategia de Google; `backend/database/seed.js` usa el pool por ser un script
operativo; y `backend/app.js` incluye `/api/health` y la entrega de páginas sin
controlador. Para las pruebas unitarias, `backend/config/db.js` expone
`getPool()`, `setPoolForTests()` y `resetPoolForTests()`; en producción `getPool()`
devuelve siempre el pool real.

La autorización tiene dos niveles: el router decide si hay sesión o rol suficiente
(`requireAuth`, `requireAdmin`) y el servicio/controlador decide si el recurso
pertenece al usuario. La creación de libros no acepta `user_id` del cuerpo: lo toma
de `req.session.user.id`. Un administrador puede usar `GET /api/books?all=true`
para listar todos los libros sin paginar, una excepción legada del panel.

## 6. Autenticación, sesión y CSRF

### 6.1 Sesión en cookie

| Aspecto | Implementación | Archivo |
| --- | --- | --- |
| Cookie y secreto | `lm.sid`, firmada con `SESSION_SECRET` obligatorio de 32+ caracteres | `backend/config/env.js`, `backend/lib/sessionStore.js` |
| Vigencia y atributos | `SESSION_TTL_HORAS` (24 por defecto), `httpOnly`, `sameSite: 'lax'`, `secure` en producción | `backend/lib/sessionStore.js` |
| Almacenamiento | PostgreSQL con `connect-pg-simple`; `MemoryStore` solo como respaldo local avisado | `backend/lib/sessionStore.js` |
| Contenido | `req.session.user = { id, name, email, role }` | `backend/controllers/authController.js` |
| Logout | `req.session.destroy()` y `clearCookie('lm.sid')` | `backend/controllers/authController.js` |

### 6.2 CSRF

El patrón es double-submit cookie con `csrf-csrf`:

1. `GET /api/csrf-token` responde `{ csrfToken }` y fija la cookie `lm.csrf`
   (`httpOnly`, `SameSite=Lax`, `Secure` en producción, `Cache-Control: no-store`).
2. Cada `POST`, `PUT`, `PATCH` o `DELETE` debe enviar el token en la cabecera
   `x-csrf-token`; la cookie viaja sola.
3. El secreto CSRF se deriva con SHA-256 de `SESSION_SECRET`, no se reutiliza
   directamente.
4. `NODE_ENV=test` desactiva la verificación. Las rutas exentas explícitas son
   `/api/csrf-token`, `/api/health` y el callback de Google.
5. Un token inválido responde `403` con `{ error: "Token CSRF inválido o ausente",
   requestId }`.

El frontend (`frontend/js/api.js`) pide el token, lo envía en las mutaciones y
reintenta una vez si el `403` indica un problema de CSRF. Swagger UI hace lo mismo
antes de cada operación mutante.

### 6.3 Passport y Google

La estrategia de Google solo se registra si existen ambas credenciales.
`GET /api/auth/google/status` informa `{ configured: true|false }`;
`GET /api/auth/google` responde `503` si faltan credenciales y, si están, redirige
a Google con `scope: ['profile','email']` y `prompt: 'select_account'`. El callback
busca el usuario por email y, si no existe, lo crea con rol `user` y
`GOOGLE_AUTH_NO_PASSWORD` como contraseña centinela. `serializeUser` guarda
`user.id` y `deserializeUser` recarga `id, name, email, role, avatar_url` desde
PostgreSQL; el callback copia el usuario a `req.session.user` y redirige a
`/dashboard.html`.

### 6.4 Qué protege cada capa

| Ruta | Middleware | Comprobación adicional |
| --- | --- | --- |
| `/api/health`, `/api/auth/register`, `login`, `logout` | Ninguno | Validación zod en el router; `health` no consulta la base. |
| `/api/auth/me`, `/api/auth/profile` | Ninguno | El controlador responde `401` sin `req.session.user`. |
| `/api/auth/google*` | Ninguno | Estado de configuración y flujo OAuth. |
| `/api/books/*` | `requireAuth` | Propiedad en SQL para leer, editar y borrar; listado, búsqueda y estadísticas filtran por la sesión. |
| `/api/users/*` | `requireAdmin` | El administrador no puede eliminarse a sí mismo. |

## 7. Frontend

El frontend no tiene framework, bundler ni paso de compilación. Son 9 páginas HTML
en `frontend/pages/`, un sistema de diseño en `frontend/css/` y siete módulos JS en
`frontend/js/`.

- **Cliente HTTP** (`api.js`): base `/api`, `credentials: 'same-origin'`, timeout de
  10 s con `AbortController`, reintento único ante errores de red, normalización de
  errores en `ApiError` (`status`, `message`, `requestId`, `detalles`), token CSRF
  y manejo central de sesión expirada con redirección a `login.html`.
- **Componentes** (`ui.js`): avisos con `aria-live`, confirmaciones con `<dialog>`,
  esqueletos de carga, estados vacíos y validación de campos con
  `aria-invalid`/`aria-describedby`.
- **Catálogo**: búsqueda con debounce y cancelación, filtros con `aria-pressed`,
  paginación local visible, preferencia de tamaño de página en `localStorage` y
  exportación por impresión nativa (sin jsPDF).
- **Accesibilidad**: `lang="es"`, un solo `h1`, enlace «Saltar al contenido», foco
  visible de 2 px, imágenes con `alt` y `prefers-reduced-motion`.
- **Tema**: tokens en `:root` y `[data-theme="dark"]`, tema claro cálido y oscuro
  cálido, preferencia persistida y respeto inicial de `prefers-color-scheme`.
- **Recursos locales**: fuentes WOFF2, fondos, portadas y `favicon.svg` en
  `frontend/assets/`. La antigua dependencia de Bootstrap, Chart.js, jsPDF y
  Google Fonts se eliminó; las ilustraciones clásicas conservan su procedencia.

## 8. Deuda técnica conocida y hoja de ruta

Los hallazgos siguientes se comprobaron en el código; se indica dónde vive el
problema.

| Deuda | Dónde | Impacto |
| --- | --- | --- |
| Columnas de usuario más angostas que la API | `backend/database/database.sql` | `users.name` es `VARCHAR(100)` y la API acepta 120; `users.email` es `VARCHAR(150)` y la API acepta 254. Un valor válido para zod pero más largo falla con SQLSTATE `22001` (400), no se guarda. |
| Sesión no regenerada al autenticar | `backend/controllers/authController.js` | El id de sesión se mantiene entre el estado anónimo y el autenticado; conviene `req.session.regenerate()` en login, registro y callback de Google. |
| Rol y nombre obsoletos en la sesión | `backend/middleware/auth.js` | `requireAdmin` lee `req.session.user.role`; un cambio de rol no rige hasta que la persona vuelve a iniciar sesión. |
| Enlace de cuentas Google por email | `backend/config/passport.js` | Si ya existe una cuenta local con el mismo email, el primer inicio con Google se vincula sin verificación adicional; además se guarda una contraseña centinela no utilizable. |
| CSP con orígenes de CDN heredados | `backend/middleware/security.js` | El frontend ya no carga CDNs, pero la CSP todavía los permite. Retirarlos permitiría una política más estricta. |
| `?all=true` sin paginar | `backend/controllers/bookController.js` | Excepción legada para el panel de administración; con catálogos grandes conviene migrar a `meta.total` y paginar. |
| Sin recuperación de contraseña ni envío de correos | `backend/` | No hay flujo de «olvidé mi contraseña»; una cuenta solo se recupera con acceso al correo o intervención manual en la base. |
| Sin subida de archivos | `backend/`, `frontend/` | Las portadas aceptan URL externa; no hay almacenamiento propio de imágenes. |
| Límites de peticiones en memoria | `backend/middleware/rateLimit.js` | Los contadores no se comparten entre instancias; un despliegue multi-proceso necesita un almacén compartido. |
| Script SQL heredado | `backend/database/seed_admin.sql` | Inserta libros para `user_id = 1` sin crear el usuario; no se usa. |
| Suite de integración omitida sin base | `backend/test/integration/` | En local, sin `TEST_DATABASE_URL`, 26 pruebas se omiten; el CI sí las ejecuta contra PostgreSQL 16. |

Hoja de ruta, en orden de riesgo:

1. Regenerar la sesión al autenticar y refrescar el rol desde la base (o invalidar
   sesiones al cambiar roles).
2. Alinear las columnas `users.name` y `users.email` con los límites de zod.
3. Retirar los orígenes de CDN de la CSP y verificar el flujo de Google con
   credenciales reales.
4. Evaluar paginación para el listado global del administrador y un almacén
   compartido de límites si se despliega en más de una instancia.
5. Agregar recuperación de contraseña y subida de portadas si el producto lo
   necesita.

## 9. Decisiones de arquitectura

| ADR | Decisión | Estado |
| --- | --- | --- |
| [0001](adr/0001-express-con-frontend-vanilla.md) | Express con frontend estático vanilla, sin SPA ni bundler | Aceptado |
| [0002](adr/0002-postgresql-con-sql-directo.md) | PostgreSQL con `pg` y SQL directo, sin ORM | Aceptado |
| [0003](adr/0003-autenticacion-por-sesion.md) | Autenticación por sesión en cookie; Passport solo para Google | Aceptado |
| [0004](adr/0004-arquitectura-en-capas.md) | Separación routes / controllers / services | Aceptado |
| [0005](adr/0005-sesiones-y-cookies.md) | Sesión de 24 h, cookie `httpOnly` y `sameSite=lax`; `MemoryStore` como deuda | Superado: la sesión actual usa PostgreSQL |
| [0006](adr/0006-estrategia-de-pruebas.md) | Pruebas HTTP con `node:test` y plan de integración | Superado: unitarias, HTTP e integración implementadas |

Los ADR 0005 y 0006 conservan el contexto de la decisión original y llevan una
nota de vigencia; el estado actual está en este documento y en
[OPERACION.md](OPERACION.md).

## 10. Pruebas, documentación y despliegue

- **Pruebas**: `node:test` con 129 casos (103 se ejecutan sin base y 26 de
  integración con PostgreSQL real). La estrategia y la cobertura están en
  [PRUEBAS.md](PRUEBAS.md) y [PRUEBAS-INTEGRACION.md](PRUEBAS-INTEGRACION.md).
- **Calidad**: ESLint 9 con flat config y Prettier; el CI ejecuta lint, la matriz
  Node 22/24 con cobertura y la suite de integración contra PostgreSQL 16.
- **API**: la especificación canónica es [openapi.yaml](openapi.yaml), servida como
  Swagger UI en `/api/docs` y como JSON en `/api/docs.json`. La referencia escrita
  está en [API.md](API.md) y el mantenimiento de la spec en [OPENAPI.md](OPENAPI.md).
- **Operación**: variables de entorno, despliegue, logs, límites y apagado ordenado
  en [OPERACION.md](OPERACION.md); Docker en [DOCKER.md](DOCKER.md).
- **Seguridad**: política de reporte en [SECURITY.md](../SECURITY.md).
