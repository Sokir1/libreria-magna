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

`npm test` ejecuta las tres capas. Sin `TEST_DATABASE_URL`, las 45 pruebas de
integración se omiten y el resultado sigue en verde:

```text
ℹ tests 205
ℹ pass 160
ℹ fail 0
ℹ skipped 45
```

Los 160 casos que pasan son 157 pruebas reales (147 unitarias + 10 HTTP) y 3
archivos auxiliares (`test/helpers/fakePool.js`, `test/support/cliente.js` y
`test/support/db.js`) que `node --test` contabiliza como archivos aprobados aunque
no declaren casos propios. Con `TEST_DATABASE_URL` apuntando a PostgreSQL 16 se
ejecutan las 205 pruebas: `pass 205`, `skipped 0`.

## 2. Suite unitaria y HTTP

La suite sin base no abre conexiones de red ni toca PostgreSQL. Los servicios
reciben un pool falso (`backend/test/helpers/fakePool.js`) que registra cada
consulta y devuelve resultados preparados. Las pruebas de `config/env.js` y del
manejador de errores en producción arrancan procesos hijos aislados.

| Archivo | Casos | Qué verifica |
| --- | ---: | --- |
| `test/unit/schemas.test.js` | 47 | Cada esquema zod con casos válidos e inválidos: correo, contraseña débil, calificación 0–5, estado/género/rol, longitudes, `page`/`limit`, orden permitido, `all`, `search`, `scope`, exportación, importación de hasta 100 libros, ids y mensajes en español. |
| `test/unit/bookService.test.js` | 27 | SQL parametrizado del CRUD: paginación, orden por lista blanca, búsqueda que escapa `%`, `_` y `\`, propiedad en `UPDATE`/`DELETE`, `getStats` agregado, exportación CSV con neutralización de fórmulas, importación transaccional y propagación de errores del pool. |
| `test/unit/authService.test.js` | 12 | Hash bcrypt distinto por llamada, verificación correcta/incorrecta, detección de correo existente, proyecciones públicas sin contraseña, paginación de usuarios y perfil. |
| `test/unit/authController.test.js` | 7 | `regenerateSession` conserva solo estado no autenticado, login y registro regeneran antes de fijar el usuario, callback de Google, login fallido sin regenerar y acciones `AUTH_LOGIN`/`AUTH_LOGIN_FAILED`/`AUTH_REGISTER` en `audit_logs`. |
| `test/unit/auditService.test.js` | 5 | Inserción parametrizada, IP desde `req` o socket, valores opcionales, recorte a 45 caracteres y tolerancia a fallos del almacén. |
| `test/unit/middleware.test.js` | 18 | `requireAuth`/`requireAdmin` (401/403/next), revalidación de usuario y rol en PostgreSQL, baja con destrucción de sesión, errores del pool, `validate` con body/query/params (400 con `detalles`), reemplazo de `req.query` con coerción y manejador central de errores (500 sin stack ni mensaje interno en producción). |
| `test/unit/env.test.js` | 6 | `config/env.js` falla con mensaje claro sin `SESSION_SECRET` o con uno corto, acepta un `.env` válido, valida credenciales de Google y no imprime secretos en sus errores. |
| `test/unit/opsRoutes.test.js` | 7 | `/api/ready` con pool falso (200/503), autorización de `/api/metrics` por sesión admin o `METRICS_TOKEN`, y contenido de contadores e histogramas por ruta y estado. |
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
npm run test:coverage   # cobertura con c8
npm run lint            # ESLint 9 (flat config)
npm run format:check    # Prettier
```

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

Comando y salida tomados de `npm run test:coverage` (c8, Node 24, con
`TEST_DATABASE_URL` apuntando a PostgreSQL 16, igual que el CI), con umbrales
bloqueantes:

```text
services/   líneas  99.33 %   ramas 94.73 %   funciones 100.00 %
schemas/    líneas  99.47 %   ramas 92.00 %   funciones 100.00 %
middleware/ líneas  97.19 %   ramas 90.90 %   funciones 100.00 %
lib/        líneas  99.30 %   ramas 87.03 %   funciones  94.11 %
routes/     líneas  90.00 %   ramas 91.66 %   funciones  87.50 %
global      líneas  93.53 %   ramas 86.83 %   funciones  94.26 %
```

| Directorio / archivo | % Líneas | % Ramas | % Funciones |
| --- | ---: | ---: | ---: |
| `services/` | 99.33 | 94.73 | 100.00 |
| `services/auditService.js` | 100.00 | 95.45 | 100.00 |
| `services/authService.js` | 100.00 | 100.00 | 100.00 |
| `services/bookService.js` | 98.89 | 93.67 | 100.00 |
| `services/sql.js` | 100.00 | 83.33 | 100.00 |
| `schemas/` | 99.47 | 92.00 | 100.00 |
| `schemas/auth.js` | 100.00 | 100.00 | 100.00 |
| `schemas/books.js` | 100.00 | 83.33 | 100.00 |
| `schemas/comunes.js` | 98.29 | 91.66 | 100.00 |
| `schemas/index.js` | 100.00 | 100.00 | 100.00 |
| `schemas/users.js` | 100.00 | 100.00 | 100.00 |
| `middleware/` | 97.19 | 90.90 | 100.00 |
| `middleware/auth.js` | 94.56 | 90.62 | 100.00 |
| `middleware/validate.js` | 100.00 | 95.65 | 100.00 |
| `middleware/security.js` | 100.00 | 100.00 | 100.00 |
| `middleware/rateLimit.js` | 100.00 | 87.50 | 100.00 |
| `middleware/csrf.js` | 92.18 | 88.88 | 100.00 |
| `middleware/notFound.js` | 100.00 | 66.66 | 100.00 |
| `lib/` | 99.30 | 87.03 | 94.11 |
| `lib/metrics.js` | 98.81 | 87.17 | 100.00 |
| `routes/` | 90.00 | 91.66 | 87.50 |
| `routes/opsRoutes.js` | 100.00 | 100.00 | 100.00 |

`npm run test:coverage` usa `c8 --check-coverage` y falla si no se alcanzan
**83 % de líneas y sentencias, 86,05 % de ramas y 68 % de funciones**. Son
umbrales por encima del baseline medido antes de este cambio (81,85 % de líneas y
sentencias, 86,03 % de ramas y 63,63 % de funciones), de modo que una regresión
de cobertura rompe la verificación. El objetivo original de **≥ 70 % de líneas**
en `services/`, `schemas/` y `middleware/` se sigue cumpliendo: 99,33 %, 99,47 %
y 97,19 % respectivamente. La medición requiere la suite completa: sin
`TEST_DATABASE_URL`, las 45 pruebas de integración se omiten y la cobertura de
ramas (85,50 %) queda por debajo del umbral de 86,05 %, así que el comando de
cobertura necesita PostgreSQL igual que el CI. `middleware/csrf.js` conserva la
cobertura de líneas más baja de `middleware/` (92,18 %) porque su camino real depende
de cookies y cabeceras de una petición HTTP; `controllers/` y `config/` también se
ejercitan sobre todo desde HTTP e integración, por lo que no entran en el objetivo
mínimo de cobertura.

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
- Pruebas E2E de navegador mantenidas en el repositorio; la captura de Swagger se
  genera con `tools/captura-api.mjs` contra una instancia real, pero no forma
  parte de `npm test`.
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
- **CodeQL**: análisis en push, PR y semanalmente.
