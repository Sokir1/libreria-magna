# Guía de contribución

Esta guía describe cómo se ejecuta, se prueba y se documenta Librería Magna. El proyecto es una aplicación Express con frontend estático y PostgreSQL; no hay bundler ni framework de frontend.

## Antes de empezar

- Para cambios pequeños (corregir un texto, una consulta o una validación), abrí un pull request acotado.
- Para cambios estructurales (nuevo almacén de sesiones, ORM, framework de frontend, cambio de capas), abrí primero un issue o una discusión. La decisión debe quedar en un ADR.
- No reescribas código ajeno ni reformatees archivos completos en un PR de otra cosa: dificulta la revisión.
- Los datos de ejemplo deben ser ficticios. No incluyas correos, nombres, contraseñas ni imágenes de personas reales.

## Requisitos

| Herramienta | Versión | Nota |
| --- | --- | --- |
| Node.js | 22 o superior | `package.json` declara `"engines": { "node": ">=22" }`. |
| npm | Incluido con Node | El repositorio usa `package-lock.json`; instalá con `npm ci`, no con `npm install`. |
| PostgreSQL | Cualquier versión con soporte para `SERIAL`, `CHECK` y claves foráneas | El esquema no usa extensiones ni características de una versión específica. |
| `psql` / `createdb` | Incluidos con PostgreSQL | Para crear la base y aplicar el esquema. |
| Git | Cualquier versión reciente | Para ramas y pull requests. |

En Windows, los comandos de esta guía usan PowerShell; en macOS o Linux, reemplazá `Copy-Item` por `cp` y `$env:VAR` por `VAR=...`.

## Puesta en marcha en 5 pasos

### 1. Clonar e instalar dependencias

```powershell
git clone <url-del-repositorio> libreria-magna
cd libreria-magna/backend
npm ci
```

No hay `package.json` en la raíz: todos los comandos de Node se ejecutan desde `backend/`.

### 2. Configurar `.env`

```powershell
Copy-Item .env.example .env
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Editá `backend/.env` y pegá el valor generado en `SESSION_SECRET`. La aplicación no arranca si el secreto falta o tiene menos de 32 caracteres (`backend/app.js`). Ajustá también `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD` y `DB_NAME` si tu PostgreSQL no usa los valores por defecto (`localhost`, `5432`, `postgres`, contraseña vacía, `libreria_pablito`).

### 3. Crear la base y aplicar el esquema

```powershell
createdb -U postgres libreria_pablito
psql -U postgres -d libreria_pablito -f database/database.sql
```

`database.sql` incluye `\c libreria_pablito;`, así que también podés ejecutarlo con `psql -U postgres -f database/database.sql`. El esquema crea `users`, `books` y sus índices con `IF NOT EXISTS`; no hay migraciones incrementales todavía.

### 4. Crear el administrador y arrancar

Configurá en `.env` un correo y una contraseña de al menos 12 caracteres:

```dotenv
SEED_ADMIN_EMAIL=admin@example.com
SEED_ADMIN_PASSWORD=una-clave-de-al-menos-12
```

```powershell
npm run seed
npm start
```

`npm run seed` crea el administrador con bcrypt y **no modifica** una cuenta existente. No hay contraseñas predeterminadas. Abrí `http://localhost:3000` para registrarte como lector o entrar con el administrador.

### 5. Verificar

En otra terminal:

```powershell
cd backend
npm test
```

La salida esperada de la suite actual es `tests 5`, `pass 5`, `fail 0`. Las pruebas HTTP no requieren PostgreSQL. Si vas a trabajar en login, registro o CRUD, levantá la base del paso 3 y probá el flujo manualmente en el navegador.

## Variables de entorno

| Variable | Obligatoria | Valor por defecto | Uso |
| --- | --- | --- | --- |
| `PORT` | No | `3000` | Puerto HTTP de Express. |
| `NODE_ENV` | No | — | En `production`, la cookie de sesión se marca `secure` y los errores `500` ocultan el detalle. |
| `SESSION_SECRET` | Sí | — | Firma de la cookie; mínimo 32 caracteres. |
| `DB_HOST` | No | `localhost` | Host de PostgreSQL. |
| `DB_PORT` | No | `5432` | Puerto de PostgreSQL. |
| `DB_USER` | No | `postgres` | Usuario de la base. |
| `DB_PASSWORD` | No | cadena vacía | Contraseña de la base. |
| `DB_NAME` | No | `libreria_pablito` | Nombre de la base. |
| `GOOGLE_CLIENT_ID` | No | — | Junto con el secreto, habilita Google OAuth. |
| `GOOGLE_CLIENT_SECRET` | No | — | Secreto del cliente de Google. |
| `SEED_ADMIN_EMAIL` | Solo para `npm run seed` | — | Correo del administrador inicial. |
| `SEED_ADMIN_PASSWORD` | Solo para `npm run seed` | — | Contraseña de al menos 12 caracteres. |

Nunca versiones `.env`: solo `.env.example` con marcadores. El callback de Google es `http://localhost:3000/api/auth/google/callback`.

## Estructura del repositorio

```
backend/
  app.js                 # middlewares, sesión, Passport, rutas, errores
  server.js              # dotenv + listen
  config/db.js           # pool de pg
  config/passport.js     # estrategia de Google y serialización
  routes/                # método, ruta y middleware de autorización
  controllers/           # validación, códigos HTTP y respuesta JSON
  services/              # lógica y SQL parametrizado
  middleware/auth.js     # requireAuth / requireAdmin
  database/database.sql  # esquema PostgreSQL
  database/seed.js       # administrador desde variables de entorno
  test/http.test.js      # pruebas HTTP con node:test
frontend/
  pages/*.html           # 9 páginas
  css/                   # estilos base y tema alternativo
  js/                    # main, auth, books, admin, profile
  assets/img/            # recursos visuales
docs/
  ARCHITECTURE.md        # contexto, capas, datos, seguridad y deuda
  API.md                 # referencia de los 18 endpoints
  adr/                   # decisiones de arquitectura en formato MADR
  GLOSARIO.md            # vocabulario del dominio
```

Regla de dependencia del backend: **routes → controllers → services → config/db**. Los controladores no importan el pool y los servicios no conocen `req` ni `res`. Si necesitás SQL, va en un servicio. Si necesitás un código HTTP, va en un controlador. Ver [ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Convenciones de código

- CommonJS (`require` / `module.exports`), dos espacios de indentación, punto y coma y comillas simples, como el resto del backend.
- Rutas delgadas: declaran el método, la ruta, el middleware y el controlador. No validan cuerpos.
- Controladores: leen `req`, validan, llaman a servicios, responden JSON y usan `try/catch` con `next(err)`.
- Servicios: reciben datos primitivos y ejecutan `pool.query` con parámetros (`$1`, `$2`). Nunca interpolen entrada del usuario en el texto SQL.
- Las rutas literales (`/search`, `/stats`) se registran antes de `/:id`.
- Los errores de la API se devuelven como `{ "error": "mensaje" }`. No devuelvas el hash de contraseña ni el objeto completo de un usuario en un endpoint público.
- Un recurso de otro usuario se rechaza con `403`; un recurso inexistente, con `404`. En las rutas de libros esto se cumple; el borrado de usuarios es la excepción documentada en [docs/API.md](docs/API.md). Si agregás una ruta con `:id`, validá que sea numérico antes de consultar.

## Pruebas

```powershell
cd backend
npm test
```

- Runner: `node:test` (nativo de Node 22), sin Jest ni Vitest.
- Estilo actual: prueba de caja negra sobre la aplicación Express montada en un puerto efímero, con `fetch` y una cookie de sesión cuando haga falta.
- `backend/test/http.test.js` define `SESSION_SECRET` antes de importar `app`; replicá ese patrón en archivos nuevos.
- La suite actual no usa PostgreSQL. Si agregás una prueba que consulte la base, documentá cómo crear y limpiar los datos, y evitá depender de una base de producción.
- Cobertura: `npm run test:coverage` (c8, reportes de texto, `lcov` y resumen). La cobertura mide lo que ejecutan las pruebas, no la calidad del diseño.
- El CI (`.github/workflows/ci.yml`) ejecuta `npm ci` y `npm test` en Node 22.

Qué probar al agregar una ruta: caso feliz, `401` sin sesión, `403` cuando corresponda, `404` de recurso inexistente, validación `400` y, si hay base, la restricción de PostgreSQL. Ver el plan de [ADR 0006](docs/adr/0006-estrategia-de-pruebas.md).

## Lint y formato

```powershell
cd backend
npm run lint
npm run lint:fix
npm run format
npm run format:check
```

**Estado actual, verificado:** el script `npm run lint` invoca `eslint .`, pero el repositorio **no incluye `eslint.config.js`**. ESLint 9 termina con:

```
ESLint couldn't find an eslint.config.(js|mjs|cjs) file.
```

No agregues una configuración de ESLint dentro de un PR de documentación o de una corrección funcional: es un cambio propio, con su justificación y su paso en CI. Mientras tanto, respetá el estilo de los archivos vecinos y no mezcles reformateos masivos con cambios de comportamiento. Los scripts de Prettier existen y usan los valores por defecto (no hay `.prettierrc` versionado); tampoco están integrados en CI.

## Commits

Se usa **Conventional Commits en español**, con el verbo en infinitivo y un alcance cuando aporta contexto. La primera línea no supera los 72 caracteres.

Formato:

```
<tipo>(<alcance opcional>): <descripción>

<cuerpo opcional: por qué, no qué>

<footer opcional: refs, breaking change>
```

Ejemplos reales del repositorio:

```
build(deps): incorporar helmet, zod, pino, csrf, swagger, eslint y herramienta de pruebas
docs: documentar arquitectura, ADRs y referencia de API
docs: reescribir guía de contribución
```

Ejemplos del tipo de cambio que se espera:

| Tipo | Ejemplo |
| --- | --- |
| `feat` | `feat(books): agregar filtro por estado de lectura` |
| `fix` | `fix(auth): regenerar la sesión al iniciar sesión` |
| `docs` | `docs(api): documentar los códigos de error de usuarios` |
| `test` | `test(books): cubrir 403 al editar un libro ajeno` |
| `refactor` | `refactor(services): unificar las consultas de estadísticas` |
| `build` | `build(deps): actualizar pg a la última versión compatible` |
| `ci` | `ci: ejecutar lint además de las pruebas` |

Reglas:

- Un commit, un cambio coherente. No mezcles correcciones, formato y documentación no relacionada.
- El cuerpo explica el motivo y el efecto; no repitas el título.
- Un cambio que rompe compatibilidad lleva `!` o `BREAKING CHANGE:` en el footer, y se discute antes.
- No incluyas `.env`, credenciales, `node_modules`, archivos temporales ni datos personales.

## Pull requests

Antes de abrir un PR, verificá:

- [ ] `npm test` pasa desde `backend/` (`pass 5`, `fail 0` en la suite actual).
- [ ] Si tocaste código, ejecutaste `npm run lint` y entendiste el estado actual de la configuración (ver arriba).
- [ ] El cambio funciona con `npm start` y una base configurada si afecta login, registro, CRUD o panel de administración.
- [ ] Agregaste o actualizaste pruebas para el comportamiento nuevo.
- [ ] Actualizaste [docs/API.md](docs/API.md) si cambió un endpoint, un campo, un código de estado o un límite.
- [ ] Actualizaste [ARCHITECTURE.md](docs/ARCHITECTURE.md) si cambió el modelo de datos, una capa o una decisión estructural.
- [ ] Registraste una decisión nueva en [docs/adr/](docs/adr/) si el cambio reemplaza o condiciona una decisión existente.
- [ ] No hay secretos, datos reales ni dependencias nuevas sin justificar.
- [ ] El diff no incluye archivos generados, reformateos completos ni cambios ajenos al alcance.
- [ ] El título y los commits siguen Conventional Commits; el PR describe el comportamiento antes y después, las pruebas realizadas y las limitaciones.

Si el PR toca solo documentación, indicá qué documento y qué afirmación se corrigió o agregó. No modifiques el código para que coincida con la documentación sin discutirlo antes: primero se verifica el comportamiento real.

## Cómo documentar un cambio

| Cambio | Qué actualizar |
| --- | --- |
| Endpoint, campo, validación o código HTTP | `docs/API.md`: la sección del endpoint, el resumen de 18 rutas y los ejemplos si cambian. |
| Tabla, columna, índice o restricción | `backend/database/database.sql`, el `erDiagram` y las tablas de `docs/ARCHITECTURE.md`. Avisá que no hay migraciones. |
| Decisión de arquitectura | Nuevo ADR `docs/adr/000N-slug.md` en formato MADR y una fila en la tabla de decisiones de `docs/ARCHITECTURE.md`. No edites un ADR aceptado para cambiar la decisión: agregá uno que lo reemplace y marcá el anterior como «Reemplazado». |
| Deuda técnica resuelta o nueva | Sección 8 de `docs/ARCHITECTURE.md`, con el archivo afectado y el impacto. |
| Término de dominio nuevo | `docs/GLOSARIO.md`, con definición y ubicación en el código. |
| Instalación, variables o uso visible | `README.md` (si el cambio lo justifica) y esta guía si afecta la puesta en marcha. |

La documentación se escribe en español, UTF-8, con Mermaid válido y enlaces relativos que existan. No uses adjetivos de marketing ni afirmes comportamientos que no puedas verificar leyendo el código. Si encontrás una discrepancia entre el código y la documentación, documentá el comportamiento real y agregá la deuda visible en `ARCHITECTURE.md`; no la escondas.

## Comunicación y seguridad

- Para un error de seguridad (por ejemplo, una ruta que expone datos de otro usuario), no abras un issue público con un ejemplo explotable: contactá a la persona mantenedora del repositorio.
- No agregues secretos de ejemplo que parezcan reales. Usá `example.com`, datos ficticios y contraseñas de juguete solo en `.env.example`.
- Las imágenes de `frontend/assets/img` conservan recursos originales del proyecto; revisá su procedencia antes de un uso comercial, como advierte el README.
- Si una tarea requiere una dependencia nueva, justificala en el PR y actualizá el lockfile desde `backend/`. No la instales solo con `npm install` sin commitear el lockfile.
