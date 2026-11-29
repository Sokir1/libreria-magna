# Pruebas de integración HTTP

Suite end-to-end que ejercita la API real sobre HTTP con PostgreSQL real:
autenticación y sesión, CRUD de libros con permisos por propietario, CSRF,
cabeceras de seguridad, límites de intentos y rutas de administración.

Las pruebas viven en `backend/test/integration/` y comparten utilidades en
`backend/test/support/`. No modifican controladores, servicios ni el esquema.

## Requisitos

- Node.js 22 o superior (probado en Node 22.23 y Node 24.15).
- Docker, o un PostgreSQL 16 accesible.
- Dependencias instaladas: `cd backend && npm ci`.

## Ejecución local

```powershell
# 1. PostgreSQL efímero (el puerto 55433 evita chocar con un Postgres local)
docker run -d --name lib-it `
  -e POSTGRES_PASSWORD=test `
  -e POSTGRES_DB=libreria_it `
  -p 55433:5432 postgres:16-alpine

# 2. URL de la base de pruebas
$env:TEST_DATABASE_URL = 'postgres://postgres:test@127.0.0.1:55433/libreria_it'

# 3. Ejecutar la suite
cd backend
npm run test:integration

# 4. Limpiar
docker rm -f lib-it
```

En Linux/macOS:

```bash
docker run -d --name lib-it \
  -e POSTGRES_PASSWORD=test -e POSTGRES_DB=libreria_it \
  -p 55433:5432 postgres:16-alpine
export TEST_DATABASE_URL='postgres://postgres:test@127.0.0.1:55433/libreria_it'
cd backend && npm run test:integration
docker rm -f lib-it
```

> **Atención:** la suite hace `TRUNCATE` de `books` y `users` entre tests. No
> apuntes `TEST_DATABASE_URL` a una base con datos que quieras conservar.

### Si `TEST_DATABASE_URL` no está definida

Cada test se marca como omitido con el mensaje
`TEST_DATABASE_URL no está definida: las pruebas de integración se omiten...`.
`npm test` sigue en verde y el runner informa `skipped` en lugar de `fail`:

```text
ℹ tests 33
ℹ pass 7
ℹ fail 0
ℹ skipped 26
```

## Variables de entorno

| Variable            | Obligatoria | Uso                                                                                                                                     |
| ------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `TEST_DATABASE_URL` | Sí          | Base PostgreSQL que usan las pruebas. Si falta, la suite se omite.                                                                      |
| `SESSION_SECRET`    | No          | `test/support/db.js` define uno fijo si el entorno no lo trae.                                                                          |
| `DATABASE_URL`      | No          | `test/support/db.js` la alinea con `TEST_DATABASE_URL` antes de cargar `app`, porque `config/db.js` solo lee `DATABASE_URL`/`DB_*`.     |
| `NODE_ENV`          | No          | La suite fuerza `test` (CSRF y límites desactivados en proceso). La app con configuración real se levanta en un hijo con `development`. |

## Qué cubre cada archivo

| Archivo                             |  Tests | Contenido                                                                                                                                                                                                                                          |
| ----------------------------------- | -----: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/integration/auth.test.js`     |      9 | Registro 201 con sesión, duplicado 409, contraseña débil 400 con `detalles`, login correcto/incorrecto, `/me` con y sin sesión, logout, perfil inválido y válido.                                                                                  |
| `test/integration/books.test.js`    |     12 | Creación ignorando `user_id` del body, actualización parcial propia, paginación `{ data, meta }`, búsqueda `q`, filtro `status`, aislamiento entre dos usuarios, 404 (no 403) para libros ajenos, borrado propio, stats y `sort` inválido sin 500. |
| `test/integration/security.test.js` |      5 | Cabeceras de helmet, rutas de admin (401/403/200), `POST` sin y con token CSRF con la configuración real, y 429 en el sexto login fallido.                                                                                                         |
| **Total**                           | **26** |                                                                                                                                                                                                                                                    |

### `test/support/db.js`

- Exige `TEST_DATABASE_URL`; si falta, exporta `motivoSkip` para que cada test
  use `{ skip }`.
- Aplica `backend/database/database.sql` y todas las migraciones de
  `backend/database/migrations/` **una vez por base**: guarda una huella SHA-256
  en la tabla `integracion_esquema` y, si otro proceso del runner ya la aplicó,
  no repite el DDL.
- Serializa las suites con `pg_advisory_lock` (clave `7285401`). Node ejecuta
  los archivos de test en paralelo; sin este cerrojo, un `TRUNCATE` de una
  suite podría vaciar la base mientras otra prueba corre.
- `limpiar()` ejecuta
  `TRUNCATE TABLE books, users RESTART IDENTITY CASCADE` y también `session`
  cuando existe (la crea `connect-pg-simple` en las pruebas de configuración
  real).
- `crearUsuario({ email, password, role, name })` inserta por SQL con
  `bcrypt.hash` para preparar escenarios sin depender del registro HTTP.
- `emailUnico(prefijo)` genera correos irrepetibles por test.

### `test/support/cliente.js`

- Cliente sobre `supertest` con `request.agent(...)`, que conserva las cookies
  de sesión.
- Pide `GET /api/csrf-token` antes de la primera petición mutante y envía el
  token en `x-csrf-token`; el token se reutiliza y se puede refrescar.
- Expone `get`, `post`, `put`, `patch`, `delete`, más atajos `registrar`,
  `iniciarSesion` y `cerrarSesion`.
- Acepta una app de Express o una URL base. La misma implementación sirve para
  la app en proceso y para la app real del test de CSRF.

## CSRF y límites: por qué se levanta otro proceso

En `NODE_ENV=test` el proyecto desactiva a propósito la verificación CSRF
(`middleware/csrf.js:45`) y todos los límites (`middleware/rateLimit.js:31`)
para no romper la suite. Por eso `security.test.js` levanta la app en un
proceso hijo con:

```text
NODE_ENV=development
NODE_TEST_CONTEXT=          (vacío, para que config/env.js no lo fuerce a test)
DATABASE_URL=<TEST_DATABASE_URL>
SESSION_SECRET=<el de la suite>
```

Así se prueba la configuración real: cookie `lm.csrf` + cabecera
`x-csrf-token`, sesión persistida con `connect-pg-simple` y los límites
efectivos de `express-rate-limit`. El hijo se espera por su salida
`LISTO:<puerto>` (sin `sleep`) y se apaga en el `after` con `SIGTERM`.

No hay una variable de entorno para “subir” los límites: el corte está
codificado con `config.isTest`. Si en el futuro se agrega una, alcanza con
exportarla en el hijo. También hay que tener en cuenta que los límites son por
IP y viven en memoria del proceso: cada archivo de test arranca su propio hijo
y, por lo tanto, sus contadores desde cero.

## Aislamiento y determinismo

- `beforeEach` limpia la base y reinicia las secuencias.
- Cada test crea sus propios usuarios con emails únicos.
- No se usan esperas arbitrarias: el arranque del hijo se resuelve por evento
  (línea `LISTO`), con un tope de 30 s para fallar con diagnóstico.
- Las suites se ejecutan una por vez mediante el advisory lock; por eso la
  duración total es la suma de los tres archivos.

## CI

El job `integracion` de `.github/workflows/ci.yml` corre en PRs y en `push` a
`main`:

- servicio `postgres:16` con healthcheck `pg_isready`;
- `npm ci` en `backend`;
- variables `NODE_ENV=test`, `SESSION_SECRET`, `TEST_DATABASE_URL` y
  `DATABASE_URL` apuntando al servicio;
- verificación de arranque de la app y `GET /api/health`;
- `npm run test:integration`.

## Script de npm

El script quedó así:

```json
"test:integration": "node --test \"test/integration/*.test.js\""
```

Se usa un glob porque el runner de Node **no acepta directorios** como
argumento: `node --test test/integration` falla con `MODULE_NOT_FOUND` en Node
22.23 y 24.15. El glob es el equivalente documentado por Node y funciona igual
en Windows, Linux y en CI.

## Hallazgos

Los tests documentan el comportamiento actual; estos puntos quedaron
marcados con `TODO(bug)` y se reportan sin corregir porque el código
involucrado pertenece a otras tareas:

| Hallazgo                                                                                                   | Ubicación                                              | Comportamiento actual                                                   |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------- |
| El borrado de un libro responde `200` con `{ message }`; la consigna de esta tarea pedía `204` sin cuerpo. | `controllers/bookController.js:123`, `docs/API.md:453` | Se testea `200` y el contrato documentado.                              |
| Un `sort` inválido responde `400`; la consigna pedía caer al orden por defecto.                            | `schemas/books.js:94`, `docs/API.md:295`               | Se testea `400` (y que nunca sea `500` ni SQL inyectado).               |
| `logout` limpia la cookie `connect.sid`, pero la sesión usa `lm.sid`.                                      | `controllers/authController.js:66`                     | La sesión se destruye igual; el navegador conserva una cookie obsoleta. |

## Notas

- `node --test` descubre todo archivo `.js` bajo `test/`, incluidos
  `support/db.js` y `support/cliente.js`. No contienen tests y el runner los
  informa como archivos aprobados; no afectan el resultado.
- Google OAuth no se prueba: depende de credenciales externas. Su estado
  público (`/api/auth/google/status`) sí queda cubierto de forma indirecta por
  las pruebas de rutas.
