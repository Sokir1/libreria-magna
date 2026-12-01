# Pruebas de Librería Magna

Estrategia de pruebas del proyecto: suite unitaria sin base de datos, pruebas HTTP
de caja negra y suite de integración contra PostgreSQL real. Todas usan el runner
nativo `node:test` y `node:assert/strict`, sin frameworks adicionales.

## 1. Capas de prueba

| Capa | Ubicación | Base de datos | Qué valida |
| --- | --- | --- | --- |
| Unitaria | `backend/test/unit/` | No, pool falso | Esquemas zod, servicios, middleware y validación de entorno. |
| HTTP | `backend/test/http.test.js` | No | Arranque de Express, estáticos, rutas privadas, validación temprana y CORS. |
| Integración | `backend/test/integration/` | PostgreSQL 16 real | Sesión, CSRF, límites, permisos, CRUD y restricciones del motor. |
| Navegador (E2E) | `backend/test/e2e/` | No, `pg-mem` | Interfaz real en Edge, recorrido completo y accesibilidad básica. Se ejecuta aparte con `npm run test:e2e`. |

`npm test` ejecuta las tres capas sin base (unitaria, HTTP e integración). Sin
`TEST_DATABASE_URL`, las 62 pruebas de integración se omiten (el archivo declara
`skip` y el runner las cuenta como omitidas) y el resultado sigue en verde:

```text
ℹ tests 382
ℹ pass 320
ℹ fail 0
ℹ skipped 62
```

Los 320 que pasan son pruebas reales (310 unitarias + 10 HTTP). Con
`TEST_DATABASE_URL` apuntando a PostgreSQL 16 se ejecutan también las 62 pruebas
de integración, para 382 en total. La suite E2E de navegador queda fuera de
`npm test` a propósito (el CI no instala Edge), suma 9 pruebas en `test/e2e/` y se
ejecuta aparte con `npm run test:e2e`; se documenta en [E2E.md](E2E.md).

## 2. Suite unitaria y HTTP

La suite sin base no abre conexiones de red ni toca PostgreSQL. Los servicios
reciben un pool falso (`backend/test/helpers/fakePool.js`) que registra cada
consulta y devuelve resultados preparados. Las pruebas de `config/env.js` y del
manejador de errores en producción arrancan procesos hijos aislados.

| Archivo | Casos | Qué verifica |
| --- | ---: | --- |
| `test/unit/schemas.test.js` | 61 | Cada esquema zod con casos válidos e inválidos: correo, contraseña débil, calificación 0–5, estado/género/rol, longitudes, `page`/`limit`, orden permitido, `all`, `search`, `scope`, exportación, importación de hasta 100 libros, ids y mensajes en español. |
| `test/unit/wishlistSchemas.test.js` | 5 | Validaciones zod de la lista de deseos: defaults, catálogo de géneros, prioridad 1–5, precio, fechas y listado paginado. |
| `test/unit/bookService.test.js` | 36 | SQL parametrizado del CRUD: paginación, orden por lista blanca, búsqueda que escapa `%`, `_` y `\`, propiedad en `UPDATE`/`DELETE`, `getStats` agregado con bloque temporal (años, meses, páginas, géneros y delta interanual), racha de lectura, exportación CSV con neutralización de fórmulas, importación transaccional y propagación de errores del pool. |
| `test/unit/loanService.test.js` | 18 | CRUD de préstamos con pool falso: propiedad por usuario, vencido vs devuelto, paginación `{data, meta}` y validaciones de entrada. |
| `test/unit/wishlistService.test.js` | 15 | CRUD de la lista de deseos con pool falso: propiedad, comprado/pendiente, orden por prioridad y validaciones. |
| `test/unit/statsController.test.js` | 2 | `GET /api/books/stats` responde 200 con el resumen y `temporal` usando el id de la sesión, y la ruta real responde 401 sin sesión antes de consultar la base. |
| `test/unit/controllers.test.js` | 16 | `bookController` y `userController` con servicios mockeados: alcance admin (`scope=all`/alias `all`), precedencia de `q`, exportación JSON/CSV, importación transaccional, 404 de recursos ajenos, mapeo del error PostgreSQL 22001 a 400, auditoría de cambio de rol y baja, y bloqueo del autoborrado. |
| `test/unit/loanController.test.js` | 10 | Contrato `{data, meta}`, propiedad libro/préstamo ajeno (404), 409 de devolución repetida, id de sesión como dueño y 401 real de la ruta. |
| `test/unit/wishlistController.test.js` | 9 | Traducción a HTTP, contrato `{data, meta}`, 404/400 y 401 real de las rutas sin base. |
| `test/unit/authService.test.js` | 18 | Hash bcrypt distinto por llamada, verificación correcta/incorrecta, detección de correo existente, proyecciones públicas sin contraseña, paginación de usuarios y perfil. |
| `test/unit/authController.test.js` | 13 | `regenerateSession` conserva solo estado no autenticado, login y registro regeneran antes de fijar el usuario, callback de Google, login fallido sin regenerar, logout con destrucción de sesión y limpieza de cookie, y acciones `AUTH_LOGIN`/`AUTH_LOGIN_FAILED`/`AUTH_REGISTER` en `audit_logs`. |
| `test/unit/auditService.test.js` | 5 | Inserción parametrizada, IP desde `req` o socket, valores opcionales, recorte a 45 caracteres y tolerancia a fallos del almacén. |
| `test/unit/middleware.test.js` | 24 | `requireAuth`/`requireAdmin` (401/403/next), revalidación de usuario y rol en PostgreSQL, baja con destrucción de sesión, errores del pool, `validate` con body/query/params (400 con `detalles`), reemplazo de `req.query` con coerción, manejador central de errores (500 sin stack ni mensaje interno en producción) y limpieza del token CSRF heredado en sesiones anónimas. |
| `test/unit/env.test.js` | 6 | `config/env.js` falla con mensaje claro sin `SESSION_SECRET` o con uno corto, acepta un `.env` válido, valida credenciales de Google y no imprime secretos en sus errores. |
| `test/unit/opsRoutes.test.js` | 8 | `/api/ready` con pool falso (200/503), autorización de `/api/metrics` por sesión admin o `METRICS_TOKEN`, y contenido de contadores e histogramas por ruta y estado. |
| `test/unit/openapiContract.test.js` | 2 | Toda operación de `docs/openapi.yaml` existe en Express y toda ruta de la API está documentada, con una excepción explícita para Swagger UI, que se monta como middleware. |
| `test/unit/schemaSync.test.js` | 6 | `docker/initdb/01-schema.sql` declara las mismas tablas, columnas, restricciones e índices que `backend/database/database.sql`, y conserva el contrato v3: `users.name` 120, `users.email` 254, `audit_logs`, `session`, `books` e índices. Sin base de datos ni red. |
| `test/unit/securityHardening.test.js` | 11 | Endurecimiento OWASP sobre la API HTTP con pool falso: payloads de inyección en `sort`, `order`, `status`, `q` y `role` rechazados o parametrizados, `role`/`id`/`user_id` ignorados en registro y perfil, contaminación de prototipos, límite de 100 KB y cabeceras de helmet. |
| `test/unit/coverRoutes.test.js` | 11 | Contrato HTTP de portadas sin PostgreSQL: 401 sin sesión, 404 de libros ajenos, 415 de magic bytes, 413 de tamaño, GET con ETag/304 y DELETE con limpieza en disco. |
| `test/unit/coverService.test.js` | 17 | Portadas locales contra pool falso y directorio temporal: magic bytes, límites, propiedad, rutas seguras, lectura y borrado. |
| `test/unit/frontendContract.test.js` | 10 | Contrato entre los formularios del frontend vanilla y los esquemas zod: opciones y límites que ambos lados aceptan. |
| `test/unit/googleLink.test.js` | 5 | Vinculación de cuentas Google sin Passport ni red: helper, opciones de la estrategia y verificación del perfil. |
| `test/unit/googleState.test.js` | 2 | El flujo de Google emite un `state` real y lo renueva en cada pedido. |
| `test/http.test.js` | 10 | Health sin base, página y assets en el mismo origen, rechazo de API privada, validación de registro sin consultar la base, ausencia de CORS para orígenes arbitrarios, CSP estricta sin CDN, Swagger UI con su política propia, export/import sin sesión y contenedores del dashboard y del panel admin. |
| `test/helpers/fakePool.js` | — | Pool falso de apoyo: `setQueryHandler`, `setNextResult`, `llamadas` y `reset`. |

## 3. Cómo ejecutar

```powershell
cd backend
npm ci                  # solo la primera vez
npm test                # unitarias + HTTP + integración (omitida sin base)
npm run test:e2e        # E2E de navegador con Edge instalado
npm run test:coverage   # cobertura con c8
npm run lint            # ESLint 9 (flat config)
npm run format:check    # Prettier
```

La suite E2E necesita Microsoft Edge y `pg-mem`; los requisitos, la cobertura y
las variables `E2E_CHANNEL` / `E2E_HEADED` están en [E2E.md](E2E.md).

Para ejecutar un solo archivo:

```powershell
node --test test/unit/bookService.test.js
```

`npm test` no requiere un archivo `.env`: cada prueba que importa `config/env.js`
define un `SESSION_SECRET` de pruebas antes del `require`. La validación de
entorno se prueba en procesos hijos con un `.env` temporal, de modo que un `.env`
real en `backend/` no altera los resultados.

La suite de integración necesita PostgreSQL y se explica en
[PRUEBAS-INTEGRACION.md](PRUEBAS-INTEGRACION.md). En resumen:

```powershell
docker run -d --name lib-it -e POSTGRES_PASSWORD=test -e POSTGRES_DB=libreria_it -p 55433:5432 postgres:16-alpine
$env:TEST_DATABASE_URL = 'postgres://postgres:test@127.0.0.1:55433/libreria_it'
cd backend
npm run test:integration
```

## 4. Costura de pruebas

Para poder sustituir PostgreSQL sin tocar controladores ni rutas,
`backend/config/db.js` conserva el `Pool` original como export y agrega:

- `getPool()`: devuelve el pool en uso.
- `setPoolForTests(pool)`: reemplaza el pool (solo pruebas).
- `resetPoolForTests()`: restaura el pool original.

Los servicios llaman a `getPool().query(...)`. El comportamiento en producción no
cambia: sin llamadas a `setPoolForTests`, `getPool()` devuelve el pool real. El
pool falso devuelve la forma de `pg` (`{ rows, rowCount }`) y expone:

```js
const { crearFakePool } = require('../helpers/fakePool');

const pool = crearFakePool();
pool.setNextResult([{ total: 3 }]); // FIFO: una respuesta por consulta
pool.setNextResult([{ id: 1 }]);
pool.setQueryHandler((sql, params) => ({ rows: [], rowCount: 0 })); // alternativa
pool.llamadas; // [{ sql, params }, ...]
pool.reset(); // limpia llamadas, cola y handler
```

## 5. Cobertura

Comando y salida tomados de `npm run test:coverage` (c8, Node 24, **sin**
`TEST_DATABASE_URL`, igual que el job de pruebas del CI), con umbrales
bloqueantes. La corrida de cobertura serializa los archivos de prueba
(`--test-concurrency=1`) para que la instrumentación de V8 no pierda datos cuando
`node --test` paraleliza procesos:

```text
services/   líneas  97.89 %   ramas 90.95 %   funciones 100.00 %
schemas/    líneas  99.87 %   ramas 92.94 %   funciones 100.00 %
middleware/ líneas  96.41 %   ramas 91.42 %   funciones  92.59 %
lib/        líneas  95.90 %   ramas 84.61 %   funciones  94.11 %
routes/     líneas  93.08 %   ramas 90.00 %   funciones  87.50 %
global      líneas  95.91 %   ramas 88.36 %   funciones  96.41 %
```

| Directorio / archivo | % Líneas | % Ramas | % Funciones |
| --- | ---: | ---: | ---: |
| `services/` | 97.89 | 90.95 | 100.00 |
| `services/auditService.js` | 100.00 | 95.45 | 100.00 |
| `services/authService.js` | 99.01 | 90.24 | 100.00 |
| `services/bookService.js` | 98.44 | 89.70 | 100.00 |
| `services/coverService.js` | 93.38 | 87.50 | 100.00 |
| `services/googleLink.js` | 97.80 | 81.81 | 100.00 |
| `services/loanService.js` | 100.00 | 97.05 | 100.00 |
| `services/sql.js` | 100.00 | 83.33 | 100.00 |
| `services/wishlistService.js` | 99.53 | 97.82 | 100.00 |
| `schemas/` | 99.87 | 92.94 | 100.00 |
| `schemas/auth.js` | 100.00 | 100.00 | 100.00 |
| `schemas/books.js` | 100.00 | 87.87 | 100.00 |
| `schemas/comunes.js` | 100.00 | 100.00 | 100.00 |
| `schemas/index.js` | 100.00 | 100.00 | 100.00 |
| `schemas/loans.js` | 99.27 | 92.30 | 100.00 |
| `schemas/users.js` | 100.00 | 100.00 | 100.00 |
| `schemas/wishlist.js` | 100.00 | 90.90 | 100.00 |
| `middleware/` | 96.41 | 91.42 | 92.59 |
| `middleware/auth.js` | 94.68 | 90.90 | 100.00 |
| `middleware/coverUpload.js` | 81.08 | 75.00 | 100.00 |
| `middleware/validate.js` | 100.00 | 95.65 | 100.00 |
| `middleware/security.js` | 100.00 | 100.00 | 100.00 |
| `middleware/rateLimit.js` | 100.00 | 100.00 | 75.00 |
| `middleware/csrf.js` | 95.14 | 90.00 | 83.33 |
| `middleware/notFound.js` | 100.00 | 66.66 | 100.00 |
| `lib/` | 95.90 | 84.61 | 94.11 |
| `lib/logger.js` | 100.00 | 77.77 | 100.00 |
| `lib/metrics.js` | 98.81 | 87.17 | 100.00 |
| `lib/sessionStore.js` | 83.05 | 75.00 | 66.66 |
| `controllers/` | 95.68 | 85.20 | 100.00 |
| `routes/` | 93.08 | 90.00 | 87.50 |
| `routes/authRoutes.js` | 89.39 | 66.66 | 100.00 |
| `routes/docsRoutes.js` | 80.50 | 57.14 | 66.66 |
| `routes/opsRoutes.js` | 100.00 | 100.00 | 100.00 |

`npm run test:coverage` usa `c8 --check-coverage` y falla si no se alcanzan
**90 % de líneas y sentencias, 84 % de ramas y 90 % de funciones**. Esos umbrales
se cumplen sin `TEST_DATABASE_URL`: la corrida del 2026-11-30 en
`mejoras-2026-11-30` (`fb7789d`) da 95,91 % de líneas (5.077/5.293), 88,36 % de
ramas (782/885) y 96,41 % de funciones (188/195). Así, el job de pruebas del CI
—matriz Node 22/24, sin PostgreSQL— y la verificación local sin base comprueban
exactamente lo mismo. El objetivo original de **≥ 70 % de líneas** en `services/`,
`schemas/` y `middleware/` se sigue cumpliendo: 97,89 %, 99,87 % y 96,41 %
respectivamente. `middleware/coverUpload.js` conserva la cobertura de líneas más
baja de `middleware/` porque su camino real procesa cargas binarias crudas (`express.raw`) y
límites de tamaño; la rama de `middleware/csrf.js` que regenera la cookie ante un
secreto anterior (líneas 53–57) sigue fuera de la corrida sin base.

## 6. Qué cubre la suite de integración

La suite de [PRUEBAS-INTEGRACION.md](PRUEBAS-INTEGRACION.md) levanta PostgreSQL
real y cubre 62 casos: registro, login, sesión, logout, perfil, CRUD de libros,
paginación con `search` y `scope=all`, aislamiento entre usuarios, 404 para
recursos ajenos, estadísticas agregadas, exportación CSV/JSON con neutralización
de fórmulas, importación transaccional, cabeceras de helmet, CSRF real en un
proceso hijo, límites de login, rutas de administración, regeneración del id de
sesión, degradación de rol inmediata, destrucción de sesión al eliminar la cuenta,
límites de columnas de usuario y eventos de `audit_logs`. El CI la ejecuta contra
un servicio `postgres:16` en cada PR y en cada push a `main`.

Quedan fuera de la automatización:

- Google OAuth con credenciales reales (solo se prueba el estado público y el
  rechazo cuando no está configurado).
- Pruebas E2E de navegador: viven en `test/e2e/` y se ejecutan a demanda con
  `npm run test:e2e` (ver [E2E.md](E2E.md)); no forman parte de `npm test` porque
  requieren Microsoft Edge instalado. La captura de Swagger se genera con
  `tools/captura-api.mjs` contra una instancia real y tampoco forma parte de
  `npm test`.
- Rendimiento y carga: el micro-benchmark manual de
  [RENDIMIENTO.md](RENDIMIENTO.md) no se ejecuta en `npm test`; sirve para
  comparaciones locales antes/después de un cambio.

## 7. Verificación de enlaces

Los enlaces relativos del README y de `docs/` se comprueban con un script corto:

```powershell
node tools/verificar-enlaces.mjs
```

El script recorre `README.md` y todos los `.md` de `docs/`, extrae los destinos de
la forma `](...)`, ignora enlaces externos, anclas y el contenido de bloques de
código, y verifica con `fs.existsSync` que cada archivo o directorio relativo
exista. Sale con código 1 y lista los enlaces rotos si encuentra alguno. También
acepta rutas concretas:

```powershell
node tools/verificar-enlaces.mjs README.md docs/OPERACION.md
```

Conviene ejecutarlo después de renombrar o mover documentos, y antes de cerrar un
cambio que toque enlaces. El resultado esperado en el estado actual es:

```text
OK: N enlaces relativos en M archivos.
```

## 8. Integración continua

- **Lint**: `npm run lint` en Node 22.
- **Pruebas**: `npm run test:coverage` en Node 22 y 24, con resumen de cobertura y
  artefacto `lcov`.
- **Integración**: servicio PostgreSQL 16, arranque de la app y
  `npm run test:integration`.
- **Docker**: construcción de la imagen en todo PR y en cada push a `main`.
  GitHub Actions no permite filtrar `paths` a nivel de job, así que el coste es
  una build por PR; el smoke con volumen nuevo protege el comportamiento
  post-merge.
- **E2E**: no se ejecuta en CI porque los runners no traen Edge; se corre en una
  máquina con Edge instalado usando `npm run test:e2e`.
- **CodeQL**: análisis en push, PR y semanalmente.
