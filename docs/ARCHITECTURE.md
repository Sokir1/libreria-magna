# Arquitectura de Librería Magna

Documento de referencia para desarrolladores. Describe la aplicación tal como está implementada, no como se planea que sea. El estado del código corresponde al commit `267bc91`; los enlaces a ADR registran el porqué de las decisiones estructurales.

Librería Magna es una aplicación web de biblioteca personal: catálogo de libros, seguimiento del estado de lectura, valoraciones, perfil y panel de administración de usuarios. Node.js 22, Express 4, PostgreSQL y un frontend estático en HTML, CSS y JavaScript sin framework ni paso de compilación.

## 1. Vista de contexto

```mermaid
flowchart LR
    Lector["Lector<br/>navegador web"]
    Admin["Administrador<br/>navegador web"]
    Sistema["Librería Magna<br/>Node.js 22 + Express 4<br/>frontend estático"]
    PostgreSQL[("PostgreSQL<br/>libreria_pablito")]
    Google["Google OAuth 2.0"]
    CDN["CDNs públicos<br/>Bootstrap, Chart.js, jsPDF"]

    Lector -->|"HTTP/HTTPS y cookie connect.sid"| Sistema
    Admin -->|"HTTP/HTTPS, panel admin.html"| Sistema
    Sistema -->|"SQL parametrizado, TCP 5432"| PostgreSQL
    Sistema <-->|"OAuth 2.0 opcional"| Google
    Sistema -->|"HTML que referencia recursos"| CDN
```

- **Lector y administrador**: el lector se registra, inicia sesión y gestiona únicamente su catálogo; el administrador ve todos los libros y administra usuarios y roles desde `frontend/pages/admin.html`.
- **PostgreSQL**: persistencia única. La base conserva el nombre histórico `libreria_pablito` (ver `backend/config/db.js`), aunque la aplicación se muestre como Librería Magna.
- **Google OAuth**: proveedor de identidad opcional. Si `GOOGLE_CLIENT_ID` o `GOOGLE_CLIENT_SECRET` faltan, el acceso local sigue funcionando y el flujo de Google responde `503`.

## 2. Vista de contenedores

```mermaid
flowchart TB
    subgraph Cliente["Navegador del usuario"]
        Frontend["Frontend estático<br/>frontend/pages, css y js"]
    end

    subgraph Proceso["Proceso Node.js 22"]
        Express["Express 4<br/>backend/app.js"]
        Sesion["express-session<br/>MemoryStore"]
        Passport["Passport<br/>Google OAuth"]
        Routers["Routers<br/>backend/routes"]
        Controladores["Controladores<br/>backend/controllers"]
        Servicios["Servicios<br/>backend/services"]
        Pool["Pool de pg<br/>backend/config/db.js"]
    end

    PostgreSQL[("PostgreSQL")]
    Google["Google OAuth 2.0"]
    CDN["CDNs públicos"]

    Frontend -->|"fetch('/api/...') same-origin"| Express
    Express -->|"sendFile y estáticos"| Frontend
    Express --> Sesion
    Express --> Passport
    Passport --> Pool
    Express --> Routers
    Routers --> Controladores
    Controladores --> Servicios
    Servicios --> Pool
    Pool -->|"TCP 5432"| PostgreSQL
    Passport <-->|"OAuth 2.0"| Google
    Frontend -.->|"scripts y estilos"| CDN
```

El proceso Node.js es único: no hay servidor de frontend separado, proxy inverso ni workers. `backend/server.js` carga `dotenv` y hace `app.listen(PORT)` con `PORT` por defecto `3000`; `backend/app.js` exporta la aplicación ya configurada, lo que permite montarla en pruebas sin abrir el puerto fijo. `express-session` usa el `MemoryStore` que trae la librería si no se configura un store: las sesiones viven en la memoria del proceso y se pierden al reiniciarlo. El paquete `connect-pg-simple` está instalado, pero no se usa todavía.

## 3. Recorrido de una petición

### 3.1 Orden de middlewares en `backend/app.js`

1. Validación de `SESSION_SECRET` (mínimo 32 caracteres) al importar el módulo. Si falta o es corto, la aplicación no arranca.
2. `app.disable('x-powered-by')` y parseo de cuerpos con `express.json()` y `express.urlencoded({ extended: true })`.
3. `express-session`: cookie firmada `connect.sid`, 24 horas, `httpOnly`, `sameSite: 'lax'` y `secure` cuando `NODE_ENV === 'production'`.
4. `passport.initialize()` y `passport.session()`: hidratan `req.user` a partir de la sesión de Passport.
5. Estáticos: `/css`, `/js` y `/assets` apuntan a `frontend/` con `express.static`.
6. Routers de API: `/api/auth`, `/api/books`, `/api/users`; además `/api/health` se declara directamente.
7. Páginas: `/` sirve `index.html`; `/:page.html` sirve una página cuyo nombre coincida con `^[a-z\-]+$`.
8. Cierre: no hay middleware CORS (frontend y API comparten origen y la prueba HTTP verifica que no se emite `Access-Control-Allow-Origin` ante un `Origin` arbitrario) ni catch-all de `/api` (una ruta desconocida cae en el 404 HTML por defecto); el manejador de errores de cuatro argumentos registra `err.message` y responde JSON con `err.status || 500`, y en producción oculta el mensaje.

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

    N->>E: POST /api/auth/login {"email","password"}
    E->>E: express.json() parsea el cuerpo
    E->>S: carga sesión desde cookie connect.sid
    S-->>E: req.session
    E->>R: enruta /api/auth/login
    R->>C: login(req, res, next)
    alt Faltan email o password
        C-->>N: 400 {"error":"Correo y contraseña son obligatorios"}
    else Datos presentes
        C->>V: findUserByEmail(email.toLowerCase())
        V->>P: pool.query(SELECT * FROM users WHERE email = $1)
        P->>DB: sentencia parametrizada
        DB-->>P: fila o conjunto vacío
        P-->>V: result.rows
        V-->>C: user o null
        alt Usuario inexistente
            C-->>N: 401 {"error":"Correo o contraseña incorrectos"}
        else Usuario existente
            C->>V: validatePassword(password, user.password)
            V->>V: bcrypt.compare
            V-->>C: true o false
            alt Contraseña correcta
                C->>S: req.session.user = {id, name, email, role}
                C-->>N: 200 {"message":"Sesión iniciada","user"}
                S-->>N: Set-Cookie connect.sid
            else Contraseña incorrecta
                C-->>N: 401 {"error":"Correo o contraseña incorrectos"}
            end
        end
    end
```

Notas del recorrido:

- El controlador nunca toca SQL; `findUserByEmail` devuelve `SELECT *`, incluido el hash, que se compara con `bcrypt.compare` y nunca se incluye en la respuesta.
- La sesión personalizada se guarda en `req.session.user`. La sesión de Passport (`req.session.passport`) existe en paralelo, pero `requireAuth` y los controladores leen solo `req.session.user`; `express-session` persiste el estado al finalizar la respuesta, en `MemoryStore` durante el desarrollo.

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

    N->>E: GET /api/books con cookie connect.sid
    E->>E: carga sesión y enruta /api/books
    E->>A: requireAuth
    alt Sin req.session.user
        A-->>N: 401 {"error":"Debes iniciar sesión para acceder"}
    else Sesión válida
        A->>C: next()
        C->>C: lee req.session.user y req.query.all
        C->>V: getBooks(user.id) o getBooks(null) si admin y all=true
        V->>P: pool.query(...) parametrizada
        P->>DB: SELECT sobre books
        DB-->>P: filas
        P-->>V: result.rows
        V-->>C: libros
        C-->>N: 200 {"books":[...]}
    end
```

El router de libros declara `/search` y `/stats` antes de `/:id`. Ese orden es funcional: si `/:id` se registrara primero, `search` y `stats` se interpretarían como identificadores. `GET /api/books/:id` hace la comprobación de propiedad en el controlador (404 si no existe, 403 si pertenece a otro usuario y el solicitante no es administrador), no en el router.

## 4. Modelo de datos

El esquema vive en `backend/database/database.sql` y se aplica con `psql`; no hay sistema de migraciones. Son dos tablas y tres índices.

```mermaid
erDiagram
    users ||--o{ books : "posee"

    users {
        integer id PK "SERIAL"
        varchar(100) name "NOT NULL"
        varchar(150) email UK "NOT NULL, único"
        varchar(255) password "NOT NULL, hash bcrypt"
        varchar(20) role "CHECK user, admin o visitante; default user"
        varchar(500) avatar_url "default cadena vacía"
        timestamp created_at "default CURRENT_TIMESTAMP"
    }

    books {
        integer id PK "SERIAL"
        integer user_id FK "NOT NULL, ON DELETE CASCADE"
        varchar(255) title "NOT NULL"
        varchar(255) author "NOT NULL"
        varchar(100) genre "default General"
        varchar(30) status "CHECK por_leer, leyendo, leido o abandonado"
        integer rating "CHECK entre 0 y 5; admite NULL"
        text notes "default cadena vacía"
        varchar(500) cover_url "default cadena vacía"
        timestamp created_at "default CURRENT_TIMESTAMP"
        timestamp updated_at "default CURRENT_TIMESTAMP"
    }
```

Restricciones e índices relevantes:

| Objeto | Definición | Efecto |
| --- | --- | --- |
| `users.email` | `VARCHAR(150) UNIQUE NOT NULL` | Impide duplicados; el registro comprueba antes con una consulta y además existe la restricción. |
| `users.role` | `CHECK (role IN ('user','admin','visitante'))` | Solo tres roles válidos. El valor por defecto es `user`. |
| `books.user_id` | `REFERENCES users(id) ON DELETE CASCADE` | Al eliminar un usuario se eliminan sus libros. |
| `books.status` | `CHECK (status IN ('por_leer','leyendo','leido','abandonado'))` | Valores de estado de lectura; por defecto `por_leer`. |
| `books.rating` | `CHECK (rating >= 0 AND rating <= 5)` | Entero de 0 a 5; la columna permite `NULL`, aunque la aplicación suele usar `0` para «sin valorar». |
| `idx_books_user_id`, `idx_books_status`, `idx_users_email` | índices sobre `books(user_id)`, `books(status)` y `users(email)` | `user_id` acelera el listado por propietario; `status` no se aprovecha hoy (las consultas filtran por usuario y estado juntos); `users(email)` es redundante porque `UNIQUE` ya crea un índice. |

`updated_at` solo cambia cuando lo actualiza explícitamente `bookService.updateBook`; no hay trigger, y `created_at` y `updated_at` usan `TIMESTAMP` sin zona horaria. El archivo `backend/database/seed_admin.sql` inserta libros para `user_id = 1` pero no crea ese usuario: es un residuo de la versión académica y no forma parte de `npm run seed`. El seed soportado es `backend/database/seed.js`, que exige `SEED_ADMIN_EMAIL` y `SEED_ADMIN_PASSWORD` (mínimo 12 caracteres), crea el administrador con bcrypt y no modifica cuentas existentes.

## 5. Capas y regla de dependencia

| Directorio | Responsabilidad | Depende de |
| --- | --- | --- |
| `backend/routes` | Declarar método, ruta y middleware de autorización; conectar con un controlador. | `controllers`, `middleware` |
| `backend/controllers` | Leer `req`, validar datos de entrada, decidir códigos HTTP y componer la respuesta JSON. No contiene SQL. | `services` |
| `backend/services` | Lógica de negocio y acceso a datos con consultas parametrizadas. Único lugar que importa el pool. | `config/db` |
| `backend/config` | Crear el pool de `pg` y configurar Passport. | librerías externas y `db` |
| `backend/middleware` | Guardas reutilizables `requireAuth` y `requireAdmin` sobre `req.session.user`. | nada del proyecto |
| `backend/database` | Esquema SQL y scripts de datos iniciales. | PostgreSQL |
| `frontend` | Páginas, estilos y llamadas `fetch` a la API. No conoce servicios ni base de datos. | API HTTP |

La regla es **routes → controllers → services → config/db**, siempre en una dirección. Un controlador no importa el pool y un servicio no conoce `req` ni `res`. `backend/app.js` es el punto de composición: importa routers, configura sesión y Passport y monta todo.

Excepciones reales a la regla: `backend/config/passport.js` consulta el pool directamente en la estrategia de Google (`SELECT` e `INSERT` sobre `users`) en lugar de reutilizar `authService`; `backend/database/seed.js` usa el pool directamente por ser un script operativo; y `backend/app.js` incluye el handler de `/api/health` y la entrega de páginas sin controlador.

La autorización tiene dos niveles: el router decide **si hay sesión o rol suficiente** (`requireAuth`, `requireAdmin`) y el controlador decide **si el recurso pertenece al usuario** (`book.user_id !== user.id`). La creación de libros no acepta `user_id` del cuerpo: lo toma de `req.session.user.id`.

## 6. Autenticación y autorización

### 6.1 Sesión en cookie

| Aspecto | Implementación | Archivo |
| --- | --- | --- |
| Cookie y secreto | `connect.sid`, firmada con `SESSION_SECRET` obligatorio de 32+ caracteres | `backend/app.js` |
| Vigencia y atributos | 24 horas (`maxAge`), `httpOnly`, `sameSite: 'lax'`, `secure` solo en producción | `backend/app.js` |
| Almacenamiento | `MemoryStore` en memoria del proceso | `backend/app.js` |
| Contenido | `req.session.user = { id, name, email, role }` | `backend/controllers/authController.js` |
| Logout | `req.session.destroy()` y `clearCookie('connect.sid')` | `backend/controllers/authController.js` |

### 6.2 Passport y Google

Passport se usa para Google OAuth, no para el login local; la estrategia solo se registra si existen ambas credenciales. `GET /api/auth/google/status` informa `{ configured: true|false }` para que el frontend decida si muestra el botón. `GET /api/auth/google` responde `503` si faltan credenciales; si están, redirige a Google con `scope: ['profile','email']` y `prompt: 'select_account'`. Google vuelve a `GET /api/auth/google/callback`: Passport busca el usuario por email y, si no existe, lo crea con rol `user`, `avatar_url` de Google y la contraseña literal `GOOGLE_AUTH_NO_PASSWORD` (un valor que nunca podrá coincidir con un hash bcrypt válido); `serializeUser` guarda `user.id` y `deserializeUser` recarga `id, name, email, role, avatar_url` desde PostgreSQL. Por último, el callback copia el usuario a `req.session.user` y redirige a `/dashboard.html`; si falla, redirige a `/login.html?error=google`.

Consecuencia: en una sesión iniciada con Google conviven `req.session.user` (usado por la aplicación) y `req.user` (hidratado por Passport). En el login local no se usa Passport; solo se escribe `req.session.user`.

### 6.3 Qué protege cada capa

| Ruta | Middleware | Comprobación adicional |
| --- | --- | --- |
| `/api/health` y `/api/auth/register`, `login`, `logout` | Ninguno | `health` no consulta la base; las otras validan en el controlador y `logout` no exige sesión. |
| `/api/auth/me` | Ninguno | El controlador responde `401` si no hay `req.session.user`. |
| `/api/auth/google/status`, `/api/auth/google`, `/api/auth/google/callback` | Ninguno | Estado de configuración y flujo OAuth. |
| `/api/books/*` | `requireAuth` | Propiedad en `getBookById`, `updateBook` y `deleteBook`; listado, búsqueda y estadísticas se filtran por `req.session.user.id`; la creación fuerza el `user_id` de la sesión. |
| `/api/users/*` | `requireAdmin` | El administrador no puede eliminarse a sí mismo; puede cambiarse el rol a sí mismo (ver deuda). |

Un administrador puede usar `GET /api/books?all=true` para listar todos los libros con `owner_name`, y puede leer, editar o eliminar el libro de cualquier usuario. La búsqueda y las estadísticas no tienen variante «todos»: siempre se calculan sobre el usuario de la sesión, incluso para un administrador.

No hay comprobación de propiedad basada en un `user_id` enviado por el cliente. Las rutas de libros actuales no presentan el IDOR que suele atribuirse a este tipo de proyecto; los riesgos vigentes son otros (rol obsoleto en sesión, autodemoción de administrador, ausencia de CSRF y de límites de intentos).

## 7. Decisiones de arquitectura

| ADR | Decisión | Estado |
| --- | --- | --- |
| [0001](adr/0001-express-con-frontend-vanilla.md) | Express con frontend estático vanilla, sin SPA ni bundler | Aceptado |
| [0002](adr/0002-postgresql-con-sql-directo.md) | PostgreSQL con `pg` y SQL directo, sin ORM | Aceptado |
| [0003](adr/0003-autenticacion-por-sesion.md) | Autenticación por sesión en cookie; Passport solo para Google | Aceptado |
| [0004](adr/0004-arquitectura-en-capas.md) | Separación routes / controllers / services | Aceptado |
| [0005](adr/0005-sesiones-y-cookies.md) | Sesión de 24 h, cookie `httpOnly` y `sameSite=lax`; `MemoryStore` como deuda | Aceptado con deuda |
| [0006](adr/0006-estrategia-de-pruebas.md) | Pruebas HTTP con `node:test` y `fetch`; integración con PostgreSQL pendiente | Aceptado con deuda |

## 8. Deuda técnica conocida y hoja de ruta

Los hallazgos siguientes se comprobaron en el código; se indica el archivo donde vive el problema.

| Deuda | Dónde | Impacto |
| --- | --- | --- |
| `MemoryStore` de `express-session` | `backend/app.js` | Las sesiones se pierden al reiniciar y no escalan a más de un proceso. `connect-pg-simple` está instalado pero sin usar. |
| Sin protección CSRF | `backend/app.js` | `sameSite: 'lax'` reduce el riesgo de POST cruzados, pero no hay token CSRF ni verificación de `Origin`. `csrf-csrf` está instalado y no se usa. |
| Sin `helmet`, rate limiting, compresión ni logs estructurados | `backend/app.js`, `backend/package.json` | Los paquetes están instalados pero no se montan; no hay cabeceras de seguridad, límite de intentos de login ni trazas con `pino`. |
| Sin validación con esquema ni ids numéricos | `backend/controllers/*.js` | Validación manual. Un `status` fuera del `CHECK`, un `rating` fuera de 0–5 o un texto más largo que la columna provoca un `500` de PostgreSQL en vez de un `400`; un `id` no numérico también llega a PostgreSQL y produce `500`. `zod` está instalado y no se usa. |
| Sesión no regenerada al autenticar | `backend/controllers/authController.js` | El id de sesión se mantiene entre el estado anónimo y el autenticado; conviene `req.session.regenerate()` en login y registro. |
| Rol y nombre obsoletos en la sesión | `backend/controllers/authController.js`, `backend/middleware/auth.js` | `requireAdmin` lee `req.session.user.role`, copiado al iniciar sesión. Si un administrador cambia el rol de una persona, el cambio no rige hasta que esa persona vuelva a iniciar sesión. |
| Autodemoción y borrado inexistente devuelven respuestas engañosas | `backend/controllers/userController.js` | `PUT /api/users/:id/role` permite que un administrador se cambie el rol a sí mismo (el frontend oculta el control, la API no); `DELETE` responde `200` aunque el usuario no exista porque no comprueba filas afectadas. |
| Sin paginación y estadísticas con cinco consultas | `backend/services/bookService.js` | `getBooks` y `searchBooks` devuelven todas las filas; `getStats` ejecuta cinco `SELECT COUNT/AVG` en serie y podría resolverse con una sola consulta agregada. |
| Búsqueda sin escapar comodines | `backend/services/bookService.js` | `%` y `_` del texto buscado se interpretan como comodines de `LIKE`; una búsqueda de `%` devuelve todo. |
| El administrador no puede buscar en todos los libros | `backend/controllers/bookController.js`, `frontend/js/books.js` | Con «ver todos» activo, la caja de búsqueda llama a `/api/books/search`, que siempre filtra por el administrador; el resultado contradice el filtro visible. |
| Enlace de cuentas Google y contraseña centinela | `backend/config/passport.js` | Si ya existe una cuenta local con el mismo email, el primer inicio con Google se vincula a ella sin verificación ni aviso; además se guarda `GOOGLE_AUTH_NO_PASSWORD` en `users.password`, un valor que no es un hash bcrypt y hace fallar el login local de esa cuenta. |
| Sin `trust proxy` | `backend/app.js` | En producción `secure: true` exige HTTPS; detrás de un proxy inverso sin `app.set('trust proxy', 1)` la cookie segura puede no establecerse. |
| Pruebas limitadas y lint sin configuración | `backend/test/http.test.js`, `backend/package.json` | Cinco pruebas HTTP sin base de datos que no cubren registro, login, CRUD ni permisos; además el script `npm run lint` existe pero no hay `eslint.config.js`, por lo que ESLint 9 termina con error. |
| Script SQL heredado | `backend/database/seed_admin.sql` | Inserta libros para `user_id = 1` sin crear el usuario; puede fallar por clave foránea. |
| Sin cola de trabajos ni procesos en segundo plano | `backend/` | Hoy no hay operaciones asíncronas, pero una importación masiva o un envío de correo bloquearía el ciclo de la petición; no existe worker ni cola. |

Hoja de ruta propuesta, en orden de riesgo:

1. Reemplazar `MemoryStore` por `connect-pg-simple` o Redis y añadir `req.session.regenerate()` al autenticar.
2. Montar `helmet`, `express-rate-limit` en `/api/auth` y una política CSRF; validar cuerpos con `zod`.
3. Corregir la autodemoción, devolver `404` al borrar usuarios inexistentes, validar ids numéricos y resolver la búsqueda del administrador sobre todos los libros.
4. Añadir paginación y una consulta agregada para las estadísticas; indexar `(user_id, status)` si el volumen lo justifica.
5. Completar pruebas de servicios y de integración con PostgreSQL (`pg-mem` o una base efímera), ejecutar lint en CI y resolver la deuda de UI (dependencias locales, estados de carga/error y foco visible).

La referencia completa de la API está en [API.md](API.md); el vocabulario del dominio, en [GLOSARIO.md](GLOSARIO.md).
