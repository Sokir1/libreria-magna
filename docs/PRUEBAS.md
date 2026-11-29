# Pruebas unitarias del backend

Documento de la suite unitaria de Librería Magna. Describe qué se prueba, cómo
ejecutarla, la cobertura medida y qué queda reservado para la suite de
integración. La suite usa `node:test` y `node:assert/strict`, sin dependencias
nuevas.

## 1. Alcance

La suite unitaria no abre conexiones de red ni toca una base PostgreSQL real.
Los servicios reciben un pool falso (`backend/test/helpers/fakePool.js`) que
registra cada consulta y devuelve resultados preparados. Las pruebas de
`config/env.js` y del manejador de errores en producción arrancan procesos hijos
aislados, también sin red.

| Archivo                         | Casos | Qué verifica                                                                                                                                                                                                               |
| ------------------------------- | ----: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/unit/schemas.test.js`     |    41 | Cada esquema zod con casos válidos e inválidos: correo, contraseña débil, calificación 0–5, estado/género/rol, longitudes, `page`/`limit`, orden permitido, `all`, ids y mensajes en español.                              |
| `test/unit/bookService.test.js` |    20 | SQL parametrizado del CRUD: paginación, orden por lista blanca, búsqueda que escapa `%`, `_` y `\`, propiedad en `UPDATE`/`DELETE`, `getStats` en una sola consulta y propagación de errores del pool.                     |
| `test/unit/authService.test.js` |    12 | Hash bcrypt distinto por llamada, verificación correcta/incorrecta, detección de correo existente, proyecciones públicas sin contraseña, paginación de usuarios y perfil.                                                  |
| `test/unit/middleware.test.js`  |    16 | `requireAuth`/`requireAdmin` (401/403/next), `validate` con body/query/params (400 con `detalles`), reemplazo de `req.query` con coerción y manejador central de errores (500 sin stack ni mensaje interno en producción). |
| `test/unit/env.test.js`         |     6 | `config/env.js` falla con mensaje claro sin `SESSION_SECRET` o con uno corto, acepta un `.env` válido, valida credenciales de Google y no imprime secretos en sus errores.                                                 |
| `test/helpers/fakePool.js`      |     — | Pool falso de apoyo: `setQueryHandler`, `setNextResult`, `llamadas` y `reset`.                                                                                                                                             |
| `test/http.test.js`             |     5 | Suite HTTP preexistente; no se modificó y debe seguir en verde.                                                                                                                                                            |

Se agregaron **95 pruebas unitarias**. `npm test` informa 101 entradas porque
también ejecuta las 5 pruebas HTTP y porque `node:test` lista el archivo auxiliar
`test/helpers/fakePool.js` como un archivo de prueba sin casos propios.

## 2. Cómo ejecutar

```powershell
cd backend
npm ci            # solo la primera vez
npm test
npm run test:coverage
```

Para ejecutar un solo archivo:

```powershell
node --test test/unit/bookService.test.js
```

`npm test` no requiere un archivo `.env`: cada prueba que importa `config/env.js`
define un `SESSION_SECRET` de pruebas antes del `require`. La validación de
entorno se prueba en procesos hijos con un `.env` temporal, de modo que un `.env`
real en `backend/` no altera los resultados.

## 3. Costura de pruebas

Para poder sustituir PostgreSQL sin tocar controladores ni rutas,
`backend/config/db.js` conserva el `Pool` original como export y agrega:

- `getPool()`: devuelve el pool en uso.
- `setPoolForTests(pool)`: reemplaza el pool (solo pruebas).
- `resetPoolForTests()`: restaura el pool original.

Los servicios llaman a `getPool().query(...)`. El comportamiento en producción no
cambia: sin llamadas a `setPoolForTests`, `getPool()` devuelve el pool real.
`backend/test/http.test.js` sigue funcionando porque el módulo exporta el mismo
`Pool` de siempre y `pool.end()` continúa disponible.

El pool falso devuelve la forma de `pg` (`{ rows, rowCount }`) y expone:

```js
const { crearFakePool } = require('../helpers/fakePool');

const pool = crearFakePool();
pool.setNextResult([{ total: 3 }]); // FIFO: una respuesta por consulta
pool.setNextResult([{ id: 1 }]);
pool.setQueryHandler((sql, params) => ({ rows: [], rowCount: 0 })); // alternativa
pool.llamadas; // [{ sql, params }, ...]
pool.reset(); // limpia llamadas, cola y handler
```

## 4. Cobertura

Comando y salida tomados de `npm run test:coverage` (c8, Node 24):

```text
services/   líneas 100.00 %   ramas 98.66 %   funciones 100.00 %
schemas/    líneas  99.41 %   ramas 91.66 %   funciones 100.00 %
middleware/ líneas  91.00 %   ramas 92.50 %   funciones  70.00 %
global      líneas  82.35 %   ramas 87.09 %   funciones  64.70 %
```

| Directorio / archivo      | % Líneas | % Ramas | % Funciones |
| ------------------------- | -------: | ------: | ----------: |
| `services/`               |   100.00 |   98.66 |      100.00 |
| `services/authService.js` |   100.00 |  100.00 |      100.00 |
| `services/bookService.js` |   100.00 |  100.00 |      100.00 |
| `services/sql.js`         |   100.00 |   83.33 |      100.00 |
| `schemas/`                |    99.41 |   91.66 |      100.00 |
| `schemas/auth.js`         |   100.00 |  100.00 |      100.00 |
| `schemas/books.js`        |   100.00 |   83.33 |      100.00 |
| `schemas/comunes.js`      |    98.16 |   90.90 |      100.00 |
| `schemas/index.js`        |   100.00 |  100.00 |      100.00 |
| `schemas/users.js`        |   100.00 |  100.00 |      100.00 |
| `middleware/`             |    91.00 |   92.50 |       70.00 |
| `middleware/auth.js`      |   100.00 |  100.00 |      100.00 |
| `middleware/validate.js`  |   100.00 |   95.65 |      100.00 |
| `middleware/security.js`  |   100.00 |  100.00 |      100.00 |
| `middleware/rateLimit.js` |   100.00 |   75.00 |       66.66 |
| `middleware/csrf.js`      |    68.65 |   66.66 |       20.00 |
| `middleware/notFound.js`  |    53.84 |  100.00 |        0.00 |

El objetivo de **≥ 70 % de líneas** en `services/`, `schemas/` y `middleware/` se
cumple: 100 %, 99.41 % y 91 % respectivamente. `csrf.js` y `notFound.js` tienen
cobertura de líneas baja porque su comportamiento depende de una petición HTTP
real (cookies, cabecera CSRF, 404 de Express); se ejercitan en la suite de
integración, no en esta suite unitaria. `npm run test:coverage` no define umbral
bloqueante: c8 informa y no falla por cobertura.

## 5. Qué queda para la suite de integración

- PostgreSQL real: ejecutar `database/database.sql` y
  `database/migrations/001_indices_y_restricciones.sql`, comprobar restricciones
  (`books_rating_check`, `books_status_check`, `users_email_lowercase_check`),
  `ON DELETE CASCADE`, índices y el comportamiento real de `ILIKE ... ESCAPE`.
- Errores de PostgreSQL que el pool falso no reproduce: violación de unicidad
  `23505` en la carrera de registro y truncamiento `22001`.
- Flujo HTTP completo con sesión y cookie `lm.sid`: registro, login, logout,
  perfil, expiración y `connect-pg-simple`.
- CSRF de extremo a extremo: `GET /api/csrf-token`, envío de `x-csrf-token`,
  rechazo 403 y rutas exentas.
- Límites de peticiones, cabeceras de helmet/CSP, compresión, CORS y respuestas
  404/405 reales.
- Google OAuth con un proveedor simulado y las rutas `/api/auth/google*`.
- Arranque de `server.js` con configuración inválida, base no disponible y
  apagado ordenado; `database/seed.js` idempotente.
- Pruebas de frontend/E2E (Playwright) para las páginas y los flujos de usuario.

## 6. Hallazgos que no se corrigen en esta tarea

La suite dejó a la vista dos comportamientos que conviene revisar por separado:

1. **Logout borra otra cookie.** `backend/controllers/authController.js:66`
   ejecuta `res.clearCookie('connect.sid')`, pero la sesión usa el nombre
   `lm.sid` (`backend/config/env.js:240` y `backend/lib/sessionStore.js:43`). La
   sesión se destruye en el servidor, pero el navegador conserva la cookie
   `lm.sid`. La referencia de API también menciona `connect.sid`.
2. **El mensaje «El id es obligatorio» es inalcanzable.**
   `backend/schemas/comunes.js:86-94` declara el mensaje
   `required_error: 'El id es obligatorio'`; sin embargo, `z.coerce.number()`
   convierte `undefined` en `NaN` antes de esa validación, así que un `id`
   ausente responde «El id debe ser numérico». El caso está cubierto con el
   mensaje real.

No se modificaron controladores, rutas ni `package.json` para corregirlos. El
único cambio en `services/*.js` es la costura `getPool()` descrita arriba.
