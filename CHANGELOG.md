# Changelog

Todos los cambios notables de este proyecto se documentan en este archivo.

El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el versionado adhiere a [Semantic Versioning](https://semver.org/lang/es/).

## [Unreleased]

### Añadido

- Subida local de portadas (`POST /api/books/:id/cover`) con validación por magic
  bytes de PNG, JPEG y WebP, límite de 2 MB y almacenamiento en `COVERS_DIR`
  (por defecto `backend/data/covers`) como `<userId>/<bookId>.<ext>`.
- Servido privado de la portada (`GET /api/books/:id/cover`) con `Content-Type`,
  `Cache-Control: private`, ETag y 404 para libros ajenos; borrado con
  `DELETE /api/books/:id/cover`, que también elimina el archivo del disco.
- Input de archivo con vista previa (`data:`) y validación de tipo/tamaño en
  `create-item.html` y `edit-item.html`; botón para quitar la portada en edición.
- Migración `006_portadas.sql` con la columna `books.cover_path`, replicada en
  `database.sql` y `docker/initdb/01-schema.sql`.
- Pruebas unitarias de `coverService`, HTTP de las rutas, integración con
  PostgreSQL y E2E de subida/visualización/borrado.

### Cambiado

- Las respuestas de libros ocultan `cover_path` y publican en `cover_url` el
  endpoint `/api/books/:id/cover` cuando existe una portada subida; las URL
  heredadas siguen aceptándose en la API.
- La CSP no cambia: `img-src 'self' data:` ya cubre las portadas servidas por la
  propia aplicación y la vista previa local.

### Corregido

- El login con Google ya no autentica sobre una cuenta local con contraseña: el
  callback rechaza el vínculo y vuelve a `/login.html?error=google` con un
  mensaje que invita a usar la clave. Las cuentas creadas por Google siguen
  entrando igual.
- El flujo de Google incorpora `state` real emitido y verificado contra la
  sesión (`passport-oauth2`), lo que cierra el login-CSRF del callback.

## [3.0.0] - 2026-11-29

### Añadido

- Endpoint de readiness `GET /api/ready` (`200` con base disponible, `503` sin ella).
- Endpoint de métricas `GET /api/metrics` en formato Prometheus, protegido por sesión
  `admin` o por el token `METRICS_TOKEN` (`401`/`403`).
- Paginación del lado del servidor en el catálogo del panel de administración con
  `scope=all`, `page`, `limit` y `search`.
- Endpoint `GET /api/books/stats` y dashboard con totales por estado, promedio de
  valoración, géneros más leídos y últimos libros terminados.
- Exportación CSV/JSON con neutralización de fórmulas e importación masiva
  transaccional de hasta 100 libros.
- Auditoría en `audit_logs` para login, registro, cambios de rol y bajas de usuarios,
  con la migración `002_alinear_usuarios_y_auditoria.sql`.
- Endpoints `/api/ready` y `/api/metrics` documentados en OpenAPI 3.1, con un test
  de contrato que verifica que la especificación y las rutas de Express coincidan.
- Umbrales bloqueantes de cobertura con `c8 --check-coverage`, micro-benchmark
  `tools/benchmark.mjs` y guía de rendimiento `docs/RENDIMIENTO.md`.
- Documentación en inglés: `README.en.md` y `docs/CASE-STUDY.md`.
- Test unitario `schemaSync` que compara tablas, restricciones e índices de
  `docker/initdb/01-schema.sql` con `backend/database/database.sql`, para que el
  esquema de Docker no vuelva a quedar atrás.

### Cambiado

- La sesión se regenera al iniciar sesión, registrarse y volver de Google; el id
  anónimo deja de valer al autenticarse.
- `requireAuth` y `requireAdmin` revalidan usuario y rol en PostgreSQL en cada
  petición protegida, de modo que una baja o degradación de rol rige de inmediato.
- La CSP es estricta (`'self'`, sin orígenes de CDN heredados) y Swagger UI usa una
  política propia en `/api/docs`.
- `GET /api/books` y `/api/books/search` devuelven siempre `{ data, meta }`;
  `?all=true` queda como alias en desuso de `scope=all` y ya no desactiva la
  paginación.
- La especificación OpenAPI documenta 26 operaciones en 23 rutas y la referencia
  escrita en `docs/API.md` incluye los endpoints operativos.
- `docker/initdb/01-schema.sql` replica el esquema v3 completo (usuarios con
  `name` 120 y `email` 254, `books`, `audit_logs`, `session`, restricciones e
  índices): un volumen nuevo ya no requiere ejecutar la migración `002` a mano.
- `docker-compose.yml` publica la app solo en `127.0.0.1` y limita `app` y `db`
  a `256m`; `PORT` reemplaza a `APP_PORT` para elegir el puerto del host,
  mientras el contenedor sigue escuchando en `3000`.

### Corregido

- `users.name` (120) y `users.email` (254) coinciden con los límites de zod.
- Las pruebas de integración cubren regeneración de sesión, rol en tiempo real,
  límites de columnas y eventos de auditoría.
- `GET /api/metrics` revalida el rol de la sesión en PostgreSQL: una degradación
  deja de ver métricas en el scrape siguiente, sin esperar a que venza la cookie.
- `backend/.npmrc` ya no declara `omit=` vacío (configuración inválida en npm 11);
  usa `include=dev` para no perder las dependencias de desarrollo cuando el
  entorno define `NODE_ENV=production`.
- La suite de integración y la de endurecimiento se alinearon con el contrato
  vigente de `/api/books/stats`, la revalidación de sesión y la auditoría de
  registro.
- La inicialización de PostgreSQL en Docker crea `audit_logs` y acepta nombres
  de hasta 120 caracteres desde el primer arranque, sin migraciones manuales.

## [1.0.0] - 2026-11-28

### Añadido

- Catálogo personal de libros con autores, géneros, estados de lectura, notas y valoración.
- Seguimiento del progreso de lectura con los estados por leer, leyendo, leído y abandonado.
- Registro e inicio de sesión con contraseñas protegidas mediante bcrypt y sesiones de Express.
- Acceso opcional con Google OAuth 2.0, sin impedir el funcionamiento del login tradicional.
- Perfil de usuario con información de la cuenta y estadísticas de lectura.
- Panel de administración para gestionar usuarios y roles.
- API REST organizada en rutas, controladores y servicios, con endpoint de salud.
- Frontend estático de nueve páginas con estilos propios y tema oscuro.
- Esquema PostgreSQL y script de datos demo con administrador configurable por variables de entorno.
- Pruebas HTTP con `node:test` para salud, archivos estáticos, autenticación requerida, validación de registro y CORS.
- Documentación de instalación, arquitectura, estructura y alcance del proyecto.

### Seguridad

- Contraseñas almacenadas con bcrypt y sal única por cuenta.
- `SESSION_SECRET` obligatorio de al menos 32 caracteres al iniciar la aplicación.
- Cookies de sesión con `httpOnly`, `SameSite=Lax` y `Secure` en producción.
- Cabecera `X-Powered-By` deshabilitada y CORS no habilitado: la API y el frontend comparten origen.
- Consultas a PostgreSQL con parámetros enlazados.

[Unreleased]: https://github.com/Sokir1/libreria-magna/compare/v3.0.0...HEAD
[3.0.0]: https://github.com/Sokir1/libreria-magna/compare/v2.0.0...v3.0.0
[1.0.0]: https://github.com/Sokir1/libreria-magna/releases/tag/v1.0.0
