# Arquitectura de Librería Magna

Documento de referencia para desarrolladores. Describe la aplicación tal como está
implementada, no como se planea que sea: el backend endurecido, la API documentada
con OpenAPI 3.1, los endpoints operativos y el frontend estático rediseñado.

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
  el mismo origen. La CSP es estricta (`'self'` para scripts, estilos y fuentes;
  `'self' data:` para imágenes): no declara ningún origen externo. Swagger UI
  recibe una política propia en `/api/docs` porque su HTML de arranque usa
  scripts y estilos en línea.
- **Operación**: `/api/health` es el liveness barato, `/api/ready` comprueba
  PostgreSQL con `SELECT 1` (`200`/`503`) y `/api/metrics` publica contadores e
  histogramas Prometheus protegidos por sesión admin o `METRICS_TOKEN`. Los
  contadores viven en memoria del proceso: no hay agregación entre réplicas.

## 2. Vista de contenedores

```mermaid
flowchart TB
    subgraph Cliente["Navegador del usuario"]
        Frontend["Frontend estático<br/>9 páginas, CSS y JS vanilla"]
    end

    subgraph Proceso["Proceso Node.js 22"]
        Express["Express 4<br/>backend/app.js"]
        Docs["Swagger UI<br/>/api/docs"]
        Ops["Rutas operativas<br/>/api/ready + /api/metrics"]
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
    Express --> Ops
    Express --> Sesion
    Express --> Passport
    Ops --> Pool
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
3. `pino-http`: asigna `req.log`, `req.id` y la cabecera `X-Request-Id`. A
   continuación `middlewareDeMetricas` cuenta cada respuesta por método, ruta y
   estado, incluidos los 404 y los errores, para alimentar `/api/metrics`.
4. Documentación de la API (`/api/docs`, `/api/docs.json`) antes del límite
   global, para que abrir Swagger no consuma cupo. Estas rutas reemplazan la CSP
   por una que permite `'unsafe-inline'` en scripts y estilos, necesario para el
   arranque de Swagger UI; el resto de la aplicación mantiene la política estricta.
5. Límite global de 300 peticiones cada 15 minutos por IP.
6. `express.json` y `express.urlencoded` con límite de 100 KB.
7. `express-session` (cookie `lm.sid`) y Passport.
8. `GET /api/csrf-token` y guard CSRF para métodos mutantes.
9. Estáticos `/css`, `/js` y `/assets` con ETag y caché de un día en producción.
10. Rutas `/api`: `GET /api/health` (liveness), el router operativo
    (`/api/ready`, `/api/metrics`), los routers de negocio con sus límites
    específicos y 404 JSON para `/api/*`.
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
    participant A as auditService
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
        C->>S: req.session.regenerate()
        S-->>C: sesión nueva con id distinto
        C->>S: req.session.user = {id, name, email, role}
        C->>A: registrar(AUTH_LOGIN)
        A->>P: INSERT INTO audit_logs
        C-->>N: 200 {"message":"Sesión iniciada","user"}
        S-->>N: Set-Cookie lm.sid nueva
    end
```

El controlador no toca SQL: `findUserByEmail` devuelve también el hash, que se
compara con `bcrypt.compare` y nunca se incluye en la respuesta. La sesión
personalizada vive en `req.session.user`; la de Passport (`req.session.passport`)
existe en paralelo para el flujo de Google. Antes de asociar el usuario, login,
registro y callback de Google llaman a `regenerateSession(req)`: el id anónimo
deja de valer y un atacante no puede fijar la sesión de la víctima. El estado no
autenticado que pudiera existir se copia a la sesión nueva; `user`, `passport` y
`cookie` se descartan. Tanto el login correcto como el fallido dejan un evento
en `audit_logs` (`AUTH_LOGIN` / `AUTH_LOGIN_FAILED`).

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

`/search`, `/stats`, `/export` e `/import` se declaran antes de `/:id` para que no
se interpreten como identificadores. La comprobación de propiedad se hace en la
misma sentencia SQL (`WHERE id = $1 AND (es_admin OR user_id = $2)`); si no hay
fila, la respuesta es `404` y nunca `403`, para no revelar la existencia de
recursos ajenos.

## 4. Modelo de datos

El esquema vive en `backend/database/database.sql` y las migraciones
incrementales en `backend/database/migrations/` (`001_indices_y_restricciones.sql`
y `002_alinear_usuarios_y_auditoria.sql`). No hay sistema de migraciones con
versionado: se aplican con `psql` en orden, y cada archivo es idempotente.

```mermaid
erDiagram
    users ||--o{ books : "posee"
    users ||--o{ audit_logs : "actor (opcional)"

    users {
        integer id PK "SERIAL"
        varchar(120) name "NOT NULL"
        varchar(254) email UK "NOT NULL, único"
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
        varchar(255) cover_path "NOT NULL, default cadena vacía; ruta relativa de la portada subida"
        timestamp created_at "NOT NULL, default CURRENT_TIMESTAMP"
        timestamp updated_at "NOT NULL, default CURRENT_TIMESTAMP"
    }

    audit_logs {
        bigint id PK "BIGSERIAL"
        integer actor_user_id FK "users.id, ON DELETE SET NULL"
        varchar(64) action "AUTH_LOGIN, AUTH_LOGIN_FAILED, ..."
        varchar(40) target_type "user"
        integer target_id "users.id"
        jsonb metadata "contexto del evento"
        varchar(45) ip_address "IPv4 o IPv6"
        timestamp created_at "NOT NULL, default CURRENT_TIMESTAMP"
    }
```

Restricciones e índices relevantes:

| Objeto | Definición | Efecto |
| --- | --- | --- |
| `users.name` | `VARCHAR(120) NOT NULL` | Coincide con el máximo de zod: un nombre válido para la API nunca falla por longitud. |
| `users.email` | `VARCHAR(254) UNIQUE NOT NULL` + `users_email_lowercase_check` | Coincide con zod, impide duplicados y exige minúsculas. |
| `users.role` | `CHECK (role IN ('user','admin','visitante'))` | Solo tres roles válidos; por defecto `user`. |
| `audit_logs.actor_user_id` | `REFERENCES users(id) ON DELETE SET NULL` | El evento sobrevive a la baja del actor. |
| `audit_logs.action` | `VARCHAR(64) NOT NULL` | Acciones de autenticación y administración de usuarios. |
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
atómicas. La auditoría es un efecto secundario *best effort*: `auditService`
inserta el evento después de la operación de negocio y, si la tabla no está
disponible, deja un aviso en el log sin romper la respuesta. Una consistencia
estricta entre negocio y auditoría requeriría una transacción explícita. El seed
soportado es `backend/database/seed.js` (idempotente y con credenciales desde
`.env`); el antiguo `seed_admin.sql` se eliminó por no formar parte del flujo.

Decisiones de la capa de datos:

- Todo el SQL usa placeholders `$n`; `sort` se traduce con una lista blanca
  (`updated_at`, `title`, `author`, `rating`), `order` solo admite `ASC`/`DESC` y
  nunca se interpola entrada del cliente.
- La búsqueda usa `ILIKE ... ESCAPE '\'` y escapa `%`, `_` y `\`, de modo que `q`
  se interpreta literalmente.
- `getBooks` y `getUsers` hacen una consulta de `COUNT(*)` y otra de filas con los
  mismos filtros y valores; `getStats` resuelve total, estados, promedio y los
  agregados temporales por `finished_at` (años, meses, páginas, valoración por
  género y racha) en una sola consulta con `COUNT(*) FILTER (WHERE ...)`,
  `AVG(...) FILTER (WHERE rating > 0)` y subconsultas `json_agg`.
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
de `req.session.user.id`. Un administrador puede usar
`GET /api/books?scope=all&page=…&limit=…` para paginar el catálogo de todos los
usuarios; `?all=true` queda como alias en desuso y ya no desactiva la paginación.

## 6. Autenticación, sesión y CSRF

### 6.1 Sesión en cookie

| Aspecto | Implementación | Archivo |
| --- | --- | --- |
| Cookie y secreto | `lm.sid`, firmada con `SESSION_SECRET` obligatorio de 32+ caracteres | `backend/config/env.js`, `backend/lib/sessionStore.js` |
| Vigencia y atributos | `SESSION_TTL_HORAS` (24 por defecto), `httpOnly`, `sameSite: 'lax'`, `secure` en producción | `backend/lib/sessionStore.js` |
| Almacenamiento | PostgreSQL con `connect-pg-simple`; `MemoryStore` solo como respaldo local avisado | `backend/lib/sessionStore.js` |
| Contenido | `req.session.user = { id, name, email, role }`, refrescado desde PostgreSQL en cada petición protegida | `backend/controllers/authController.js`, `backend/middleware/auth.js` |
| Regeneración | `regenerateSession(req)` antes de asociar el usuario en login, registro y callback de Google; conserva solo estado no autenticado | `backend/controllers/authController.js` |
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
PostgreSQL; el callback regenera la sesión, copia el usuario a `req.session.user`,
registra `AUTH_LOGIN` y redirige a `/dashboard.html`.

### 6.4 Qué protege cada capa

| Ruta | Middleware | Comprobación adicional |
| --- | --- | --- |
| `/api/health`, `/api/auth/register`, `login`, `logout` | Ninguno | Validación zod en el router; `health` no consulta la base. |
| `/api/auth/me` | Ninguno | El controlador responde `401` sin `req.session.user`. |
| `/api/auth/profile` | `requireAuth` | El controlador actualiza solo `name` y `avatar_url` del usuario de la sesión. |
| `/api/auth/google*` | Ninguno | Estado de configuración y flujo OAuth; el callback regenera la sesión. |
| `/api/books/*` | `requireAuth` | La sesión se revalida contra PostgreSQL; propiedad en SQL para leer, editar y borrar. |
| `/api/users/*` | `requireAdmin` | El rol actual se lee de PostgreSQL; el administrador no puede eliminarse a sí mismo. |
| `/api/ready` | Ninguno | `SELECT 1` contra PostgreSQL; responde `200` o `503`. |
| `/api/metrics` | `autorizarMetricas` | Sesión `admin` revalidada en PostgreSQL o `METRICS_TOKEN` comparado en tiempo constante. |

`requireAuth` y `requireAdmin` no confían en `req.session.user` para siempre: en
cada petición buscan al usuario por id y refrescan nombre, correo y rol. Si la
cuenta ya no existe, destruyen la sesión y responden `401`; si existe pero perdió
el rol `admin`, responden `403` y dejan la sesión con el rol real. Esto hace que
una baja o una degradación de rol rijan de inmediato, sin esperar un nuevo login.

## 7. Frontend

El frontend no tiene framework, bundler ni paso de compilación. Son 9 páginas HTML
en `frontend/pages/`, un sistema de diseño en `frontend/css/` y ocho módulos JS en
`frontend/js/`.

- **Cliente HTTP** (`api.js`): base `/api`, `credentials: 'same-origin'`, timeout de
  10 s con `AbortController`, reintento único ante errores de red, normalización de
  errores en `ApiError` (`status`, `message`, `requestId`, `detalles`), token CSRF
  y manejo central de sesión expirada con redirección a `login.html`.
- **Componentes** (`ui.js`): avisos con `aria-live`, confirmaciones con `<dialog>`,
  esqueletos de carga, estados vacíos y validación de campos con
  `aria-invalid`/`aria-describedby`.
- **Catálogo**: búsqueda con debounce y cancelación, filtros con `aria-pressed`,
  paginación del servidor (`page`/`limit` y `meta.totalPages`) con preferencia de
  tamaño de página en `localStorage`, estadísticas del dashboard y exportación por
  impresión nativa (sin jsPDF).
- **Panel de administración**: usuarios y catálogo global paginados en el
  servidor, búsqueda por `search`, gráficos de estadísticas y exportación
  CSV/JSON / importación masiva por lotes.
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
| Enlace de cuentas Google por email | `backend/config/passport.js` | Si ya existe una cuenta local con el mismo email, el primer inicio con Google se vincula sin verificación adicional; además se guarda una contraseña centinela no utilizable. |
| Sin recuperación de contraseña ni envío de correos | `backend/` | No hay flujo de «olvidé mi contraseña»; una cuenta solo se recupera con acceso al correo o intervención manual en la base. |
| Límites de peticiones en memoria | `backend/middleware/rateLimit.js` | Los contadores no se comparten entre instancias; un despliegue multi-proceso necesita un almacén compartido. |
| Métricas en memoria | `backend/lib/metrics.js` | Los contadores e histogramas viven en el proceso: Prometheus debe raspar cada réplica y no se agregan entre instancias. |
| Suite de integración omitida sin base | `backend/test/integration/` | En local, sin `TEST_DATABASE_URL`, 62 pruebas se omiten; el CI sí las ejecuta contra PostgreSQL 16. |

Los problemas de sesión, rol, columnas y CSP de la revisión anterior están
resueltos: la sesión se regenera al autenticar, el middleware revalida al usuario
en PostgreSQL, `users.name`/`users.email` admiten 120/254 caracteres y la CSP no
declara CDNs. La auditoría de eventos vive en `audit_logs`. La paginación del
catálogo global del administrador, las estadísticas, la exportación/importación
segura, los endpoints `/api/ready` y `/api/metrics` y el contrato OpenAPI forman
parte del producto actual y de la suite de verificación.

Hoja de ruta, en orden de riesgo:

1. Verificar el flujo de Google con credenciales reales y decidir si el enlace de
   cuentas por email necesita una confirmación adicional.
2. Evaluar un almacén compartido para los límites y las métricas si se despliega
   en más de una instancia.
3. Agregar recuperación de contraseña si el producto lo necesita.

## 9. Decisiones de arquitectura

| ADR | Decisión | Estado |
| --- | --- | --- |
| [0001](adr/0001-express-con-frontend-vanilla.md) | Express con frontend estático vanilla, sin SPA ni bundler | Aceptado |
| [0002](adr/0002-postgresql-con-sql-directo.md) | PostgreSQL con `pg` y SQL directo, sin ORM | Aceptado |
| [0003](adr/0003-autenticacion-por-sesion.md) | Autenticación por sesión en cookie; Passport solo para Google | Aceptado |
| [0004](adr/0004-arquitectura-en-capas.md) | Separación routes / controllers / services | Aceptado |
| [0005](adr/0005-sesiones-y-cookies.md) | Sesión de 24 h, cookie `httpOnly` y `sameSite=lax`; `MemoryStore` como deuda | Superado: la sesión actual usa PostgreSQL |
| [0006](adr/0006-estrategia-de-pruebas.md) | Pruebas HTTP con `node:test` y plan de integración | Superado: unitarias, HTTP e integración implementadas |
| [0007](adr/0007-regeneracion-sesion-y-revalidacion-rol.md) | Regeneración del id de sesión al autenticar y revalidación del usuario y su rol en PostgreSQL en cada petición protegida | Aceptado |
| [0008](adr/0008-csp-estricta-y-auditoria-eventos.md) | CSP estricta sin CDN, política propia para Swagger UI y auditoría de eventos en `audit_logs` | Aceptado |
| [0009](adr/0009-paginacion-admin-export-import-transaccional.md) | Paginación administrativa, analítica de lectura y exportación/importación transaccional | Aceptado |
| [0010](adr/0010-observabilidad-prometheus-y-pruebas-e2e.md) | Observabilidad en formato Prometheus, contrato OpenAPI y pruebas de extremo a extremo | Aceptado |

Los ADR 0005 y 0006 conservan el contexto de la decisión original y llevan una
nota de vigencia; el estado actual está en este documento y en
[OPERACION.md](OPERACION.md). Los ADR [0007](adr/0007-regeneracion-sesion-y-revalidacion-rol.md),
[0008](adr/0008-csp-estricta-y-auditoria-eventos.md),
[0009](adr/0009-paginacion-admin-export-import-transaccional.md) y
[0010](adr/0010-observabilidad-prometheus-y-pruebas-e2e.md) documentan las
decisiones de seguridad, paginación y observabilidad de la ola 2.

## 10. Pruebas, documentación y despliegue

- **Pruebas**: `node:test` con 382 casos (320 se ejecutan sin base y 62 de
  integración con PostgreSQL real; con `TEST_DATABASE_URL` se ejecutan los 382) y
  4 pruebas E2E de navegador con Edge headless, aparte, vía `npm run test:e2e`. La
  estrategia y la cobertura están en [PRUEBAS.md](PRUEBAS.md) y
  [PRUEBAS-INTEGRACION.md](PRUEBAS-INTEGRACION.md). La corrida del 2026-11-30 en
  `mejoras-2026-11-30` (`fb7789d`) da 95,91 % de líneas (5.077/5.293), 88,36 % de
  ramas (782/885) y 96,41 % de funciones (188/195), con 0 errores de ESLint.
- **Calidad**: ESLint 9 con flat config y Prettier; `npm run test:coverage` aplica
  umbrales con `c8 --check-coverage` y el CI ejecuta lint, la matriz Node 22/24
  con cobertura y la suite de integración contra PostgreSQL 16.
- **API**: la especificación canónica es [openapi.yaml](openapi.yaml), con 38
  operaciones en 30 rutas, servida como Swagger UI en `/api/docs` y como JSON en
  `/api/docs.json`. `openapiContract.test.js` verifica que la spec y las rutas de
  Express coincidan. La referencia escrita está en [API.md](API.md) y el
  mantenimiento de la spec en [OPENAPI.md](OPENAPI.md).
- **Operación**: variables de entorno, despliegue, logs, límites, readiness,
  métricas y apagado ordenado en [OPERACION.md](OPERACION.md); procedimientos de
  guardia, diagnóstico y respuesta a incidentes en
  [RUNBOOK-OPERACION.md](RUNBOOK-OPERACION.md); rendimiento y benchmark en
  [RENDIMIENTO.md](RENDIMIENTO.md); Docker en [DOCKER.md](DOCKER.md).
- **Seguridad**: política de reporte en [SECURITY.md](../SECURITY.md).
