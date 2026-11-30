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
`TEST_DATABASE_URL`, las 56 pruebas de integración se omiten (el archivo declara
`skip` y el runner las cuenta como omitidas) y el resultado sigue en verde:

```text
ℹ tests 359
ℹ pass 303
ℹ fail 0
ℹ skipped 56
```

Los 303 que pasan son pruebas reales (293 unitarias + 10 HTTP). Con
`TEST_DATABASE_URL` apuntando a PostgreSQL 16 se ejecutan también las 56 pruebas
de integración, para 359 en total. La suite E2E de navegador queda fuera de
`npm test` a propósito (el CI no instala Edge), suma 9 pruebas en `test/e2e/` y se
ejecuta aparte con `npm run test:e2e`; se documenta en [E2E.md](E2E.md).

## 2. Suite unitaria y HTTP

La suite sin base no abre conexiones de red ni toca PostgreSQL. Los servicios
reciben un pool falso (`backend/test/helpers/fakePool.js`) que registra cada
consulta y devuelve resultados preparados. Las pruebas de `config/env.js` y del
manejador de errores en producción arrancan procesos hijos aislados.

| Archivo | Casos | Qué verifica |
| --- | ---: | --- |
| `test/unit/schemas.test.js` | 47 | Cada esquema zod con casos válidos e inválidos: correo, contraseña débil, calificación 0–5, estado/género/rol, longitudes, `page`/`limit`, orden permitido, `all`, `search`, `scope`, exportación, importación de hasta 100 libros, ids y mensajes en español. |
| `test/unit/bookService.test.js` | 30 | SQL parametrizado del CRUD: paginación, orden por lista blanca, búsqueda que escapa `%`, `_` y `\`, propiedad en `UPDATE`/`DELETE`, `getStats` agregado con bloque temporal (años, meses, páginas, géneros y delta interanual), racha de lectura, exportación CSV con neutralización de fórmulas, importación transaccional y propagación de errores del pool. |
| `test/unit/statsController.test.js` | 2 | `GET /api/books/stats` responde 200 con el resumen y `temporal` usando el id de la sesión, y la ruta real responde 401 sin sesión antes de consultar la base. |
| `test/unit/controllers.test.js` | 15 | `bookController` y `userController` con servicios mockeados: alcance admin (`scope=all`/alias `all`), precedencia de `q`, exportación JSON/CSV, importación transaccional, 404 de recursos ajenos, mapeo del error PostgreSQL 22001 a 400, auditoría de cambio de rol y baja, y bloqueo del autoborrado. |
| `test/unit/authService.test.js` | 12 | Hash bcrypt distinto por llamada, verificación correcta/incorrecta, detección de correo existente, proyecciones públicas sin contraseña, paginación de usuarios y perfil. |
| `test/unit/authController.test.js` | 9 | `regenerateSession` conserva solo estado no autenticado, login y registro regeneran antes de fijar el usuario, callback de Google, login fallido sin regenerar, logout con destrucción de sesión y limpieza de cookie, y acciones `AUTH_LOGIN`/`AUTH_LOGIN_FAILED`/`AUTH_REGISTER` en `audit_logs`. |
| `test/unit/auditService.test.js` | 5 | Inserción parametrizada, IP desde `req` o socket, valores opcionales, recorte a 45 caracteres y tolerancia a fallos del almacén. |
| `test/unit/middleware.test.js` | 18 | `requireAuth`/`requireAdmin` (401/403/next), revalidación de usuario y rol en PostgreSQL, baja con destrucción de sesión, errores del pool, `validate` con body/query/params (400 con `detalles`), reemplazo de `req.query` con coerción y manejador central de errores (500 sin stack ni mensaje interno en producción). |
| `test/unit/env.test.js` | 6 | `config/env.js` falla con mensaje claro sin `SESSION_SECRET` o con uno corto, acepta un `.env` válido, valida credenciales de Google y no imprime secretos en sus errores. |
| `test/unit/opsRoutes.test.js` | 8 | `/api/ready` con pool falso (200/503), autorización de `/api/metrics` por sesión admin o `METRICS_TOKEN`, y contenido de contadores e histogramas por ruta y estado. |
| `test/unit/openapiContract.test.js` | 2 | Toda operación de `docs/openapi.yaml` existe en Express y toda ruta de la API está documentada, con una excepción explícita para Swagger UI, que se monta como middleware. |
| `test/unit/schemaSync.test.js` | 4 | `docker/initdb/01-schema.sql` declara las mismas tablas, columnas, restricciones e índices que `backend/database/database.sql`, y conserva el contrato v3: `users.name` 120, `users.email` 254, `audit_logs`, `session`, `books` e índices. Sin base de datos ni red. |
| `test/unit/securityHardening.test.js` | 11 | Endurecimiento OWASP sobre la API HTTP con pool falso: payloads de inyección en `sort`, `order`, `status`, `q` y `role` rechazados o parametrizados, `role`/`id`/`user_id` ignorados en registro y perfil, contaminación de prototipos, límite de 100 KB y cabeceras de helmet. |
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
services/   líneas  98.30 %   ramas 91.06 %   funciones 100.00 %
schemas/    líneas  99.87 %   ramas 92.94 %   funciones 100.00 %
middleware/ líneas  89.48 %   ramas 81.92 %   funciones  80.76 %
lib/        líneas  95.84 %   ramas 83.01 %   funciones  94.11 %
routes/     líneas  91.93 %   ramas 92.10 %   funciones  87.50 %
global      líneas  94.84 %   ramas 87.26 %   funciones  94.73 %
```

| Directorio / archivo | % Líneas | % Ramas | % Funciones |
| --- | ---: | ---: | ---: |
| `services/` | 98.30 | 91.06 | 100.00 |
| `services/auditService.js` | 100.00 | 95.45 | 100.00 |
| `services/authService.js` | 100.00 | 96.77 | 100.00 |
| `services/bookService.js` | 99.37 | 87.76 | 100.00 |
| `services/coverService.js` | 93.38 | 87.50 | 100.00 |
| `services/sql.js` | 100.00 | 83.33 | 100.00 |
| `schemas/` | 99.87 | 92.94 | 100.00 |
| `schemas/auth.js` | 100.00 | 100.00 | 100.00 |
| `schemas/books.js` | 100.00 | 87.87 | 100.00 |
| `schemas/comunes.js` | 100.00 | 100.00 | 100.00 |
| `schemas/index.js` | 100.00 | 100.00 | 100.00 |
| `schemas/users.js` | 100.00 | 100.00 | 100.00 |
| `middleware/` | 89.48 | 81.92 | 80.76 |
| `middleware/auth.js` | 94.68 | 90.90 | 100.00 |
| `middleware/coverUpload.js` | 81.08 | 75.00 | 100.00 |
| `middleware/validate.js` | 100.00 | 95.65 | 100.00 |
| `middleware/security.js` | 100.00 | 100.00 | 100.00 |
| `middleware/rateLimit.js` | 100.00 | 75.00 | 66.66 |
| `middleware/csrf.js` | 65.97 | 30.00 | 33.33 |
| `middleware/notFound.js` | 100.00 | 66.66 | 100.00 |
| `lib/` | 95.84 | 83.01 | 94.11 |
| `lib/metrics.js` | 98.81 | 87.17 | 100.00 |
| `controllers/` | 95.61 | 84.84 | 100.00 |
| `routes/` | 91.93 | 92.10 | 87.50 |
| `routes/opsRoutes.js` | 100.00 | 100.00 | 100.00 |

`npm run test:coverage` usa `c8 --check-coverage` y falla si no se alcanzan
**90 % de líneas y sentencias, 84 % de ramas y 90 % de funciones**. Esos umbrales
se cumplen sin `TEST_DATABASE_URL`: la corrida real da 94,84 % de líneas, 87,26 %
de ramas y 94,73 % de funciones. Así, el job de pruebas del CI —matriz Node 22/24,
sin PostgreSQL— y la verificación local sin base comprueban exactamente lo mismo.
El objetivo original de **≥ 70 % de líneas** en `services/`, `schemas/` y
`middleware/` se sigue cumpliendo: 98,30 %, 99,87 % y 89,48 % respectivamente.
`middleware/csrf.js` conserva la cobertura de líneas más baja de `middleware/`
(65,97 %) porque su camino real depende de cookies y cabeceras de una petición
HTTP y en `NODE_ENV=test` queda desactivado; `config/` y `middleware/rateLimit.js`
también dependen de escenarios de proceso (arranque sin base, límites reales) que se
validan en las suites de integración y E2E, por eso su cobertura es más baja y se
compensa con la de servicios, esquemas y controladores.

## 6. Qué cubre la suite de integración

La suite de [PRUEBAS-INTEGRACION.md](PRUEBAS-INTEGRACION.md) levanta PostgreSQL
real y cubre 45 casos: registro, login, sesión, logout, perfil, CRUD de libros,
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
- **Docker**: construcción de la imagen en push a `main`.
- **E2E**: no se ejecuta en CI porque los runners no traen Edge; se corre en una
  máquina con Edge instalado usando `npm run test:e2e`.
- **CodeQL**: análisis en push, PR y semanalmente.
