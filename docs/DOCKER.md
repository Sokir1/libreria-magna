# Ejecutar Librería Magna con Docker

Este entorno empaqueta la aplicación Express, el frontend estático y
PostgreSQL 16 en dos contenedores coordinados por Docker Compose. No hace falta
tener Node.js ni PostgreSQL instalados en el equipo.

## Requisitos

- Docker Desktop (Windows o macOS) o Docker Engine con el plugin Compose v2.
- Docker Compose v2.20 o superior; el arranque usa `docker compose up --wait`.
- Puerto `3000` libre, o el que definas en `PORT` (se publica solo en
  `127.0.0.1`).
- PowerShell 5.1 o superior para `scripts/docker.ps1` (opcional: también puedes
  usar `docker compose` directamente).

Comprueba la instalación:

```powershell
docker version
docker compose version
```

## Arranque rápido (3 comandos)

Desde la raíz del repositorio:

```powershell
Copy-Item .env.example .env
docker compose up -d --build --wait
docker compose exec app node database/seed.js
```

Abre **http://localhost:3000** e inicia sesión con el correo y la contraseña
configurados en `SEED_ADMIN_EMAIL` y `SEED_ADMIN_PASSWORD`. Reemplaza los
valores de ejemplo del `.env` antes de sembrar.

Con el script de apoyo, los mismos pasos son:

```powershell
Copy-Item .env.example .env
.\scripts\docker.ps1 up
.\scripts\docker.ps1 seed
```

> Si PowerShell bloquea el script por la política de ejecución, usa
> `powershell -ExecutionPolicy Bypass -File scripts\docker.ps1 up`.

> **Portadas en un volumen creado antes de esta versión:** la imagen crea
> `/app/backend/data/covers` con dueño `node`, pero un volumen
> `datos_portadas` que ya existía conserva `root:root` y las subidas
> responden `500` (`EACCES`). Repáralo sin borrar datos:
>
> ```powershell
> docker compose run --rm --no-deps --user root app chown -R node:node /app/backend/data/covers
> ```
>
> No uses `docker compose down -v` ni `reset` para esto: borran la base de
> datos y también las portadas.

## Servicios y puertos

| Servicio | Origen | Puerto | Función |
| --- | --- | --- | --- |
| `app` | `backend/Dockerfile` (`node:22-alpine`) | `127.0.0.1:${PORT:-3000}` → `3000` | Express, API, sesiones y frontend estático |
| `db` | `postgres:16-alpine` | `5432`, solo en la red interna | PostgreSQL con volumen persistente |

- Ambos servicios comparten la red `magna`; la aplicación conecta a `db:5432`.
- La app se publica solo en la interfaz de loopback (`127.0.0.1`): no queda
  expuesta a la red. El puerto interno del contenedor siempre es `3000`; para
  abrir otro puerto del host definí `PORT` en `.env` (por ejemplo `PORT=8080`
  y abre `http://localhost:8080`). Compose sobrescribe `PORT` dentro del
  contenedor para que siga escuchando en `3000`.
- `app` y `db` tienen `mem_limit: 256m`: alcanza para la demo y evita que un
  contenedor acapare la memoria del anfitrión.
- El contenedor de la aplicación corre como el usuario `node` (no root). La
  imagen define `NODE_ENV=production`; la plantilla local usa `development`
  para permitir la sesión por HTTP (ver más abajo) y el healthcheck consulta
  `/api/health`.
- El esquema se ejecuta una sola vez al crear el volumen, mediante
  `docker/initdb/01-schema.sql`. Es una copia completa de
  `backend/database/database.sql` (se omite `\c` porque el entrypoint ya conecta
  a `POSTGRES_DB`) e incluye `users` con `name`/`email` de 120/254, `books`,
  `audit_logs`, `session`, restricciones e índices: un volumen nuevo **no**
  necesita ejecutar las migraciones `001`/`002` a mano. El test
  `backend/test/unit/schemaSync.test.js` falla si la copia se desincroniza.

## Variables de entorno

Docker Compose lee `.env` de la raíz para interpolar valores y además lo inyecta
en el contenedor mediante `env_file`.

| Variable | Obligatoria | Valor por defecto | Descripción |
| --- | --- | --- | --- |
| `PORT` | No | `3000` | Puerto publicado en `127.0.0.1`; el contenedor siempre escucha en `3000`. |
| `NODE_ENV` | No | `production` en la imagen; `development` en `.env.example` | Modo de Express. |
| `SESSION_SECRET` | Sí | — | Secreto de sesión de 32 caracteres o más. |
| `POSTGRES_DB` | No | `libreria_pablito` | Nombre de la base de datos. |
| `POSTGRES_USER` | No | `postgres` | Usuario de PostgreSQL. |
| `POSTGRES_PASSWORD` | Sí | — | Contraseña de PostgreSQL. |
| `SEED_ADMIN_EMAIL` | Solo para `seed` | — | Correo del administrador demo. |
| `SEED_ADMIN_PASSWORD` | Solo para `seed` | — | Contraseña de al menos 12 caracteres. |
| `GOOGLE_CLIENT_ID` | No | vacío | OAuth de Google; opcional. |
| `GOOGLE_CLIENT_SECRET` | No | vacío | OAuth de Google; opcional. |

`backend/config/db.js` acepta `DATABASE_URL` (tiene prioridad) o las variables
`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD` y `DB_NAME`. Compose define estas
últimas a partir de las variables `POSTGRES_*` y apunta `DB_HOST` a `db`.

Genera un secreto propio (no uses el valor de ejemplo):

```powershell
docker run --rm node:22-alpine node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Cookie de sesión y HTTPS

La imagen define `NODE_ENV=production`, modo en el que express-session marca la
cookie como `Secure` y no la emite si la conexión no es TLS. Por eso la
plantilla `.env.example` usa `NODE_ENV=development` para la demo local por HTTP.
Para un despliegue real, cambia `NODE_ENV=production` en `.env`, publica la
aplicación detrás de HTTPS y vuelve a crear el contenedor. Con `production` y
HTTP simple el inicio de sesión no persistirá.

## Sembrar datos demo

El script `backend/database/seed.js` crea únicamente la cuenta administradora a
partir de `SEED_ADMIN_EMAIL` y `SEED_ADMIN_PASSWORD`; no hay contraseñas
predeterminadas. Si la cuenta ya existe, no la modifica.

1. Define ambas variables en `.env` (la contraseña debe tener al menos 12
   caracteres).
2. Si cambiaste el `.env` después de arrancar, recrea la aplicación:
   `docker compose up -d --wait`.
3. Ejecuta:

```powershell
.\scripts\docker.ps1 seed
# Equivalente:
docker compose exec app node database/seed.js
```

Los lectores pueden registrarse desde la propia interfaz. La contraseña del
administrador demo no se muestra en los logs.

## Logs

```powershell
.\scripts\docker.ps1 logs          # todos los servicios, en vivo
.\scripts\docker.ps1 logs app      # solo la aplicación
docker compose logs -f --tail=200 db
```

## Detener, actualizar y resetear

```powershell
# Detener sin borrar datos
.\scripts\docker.ps1 down          # docker compose down

# Reconstruir tras cambiar código
docker compose up -d --build --wait

# Borrar contenedores y volumen de PostgreSQL (destructivo)
.\scripts\docker.ps1 reset         # pide confirmación
.\scripts\docker.ps1 reset -Force  # sin confirmación
# Equivalente directo: docker compose down --volumes
```

`reset` elimina la base completa. El siguiente `up` vuelve a ejecutar
`docker/initdb/01-schema.sql` y necesitarás sembrar el administrador otra vez.

Las portadas subidas viven en el volumen `datos_portadas` montado en
`/app/backend/data/covers` (`COVERS_DIR`). `reset` también las borra, así que
hacé una copia si necesitás conservarlas:

```powershell
docker compose exec app tar czf - -C /app/backend/data/covers . > portadas.tgz
```

## Acceder a PostgreSQL

```powershell
.\scripts\docker.ps1 psql
# Equivalente:
docker compose exec db psql -U postgres -d libreria_pablito
```

Ejemplos dentro de psql: `\dt` para listar tablas y `SELECT id, email, role FROM
users;` para revisar cuentas.

## Verificar el estado

```powershell
docker compose config      # valida el YAML y las variables
docker compose ps          # estado y healthchecks
curl http://localhost:3000/api/health
# {"status":"ok"}
```

La imagen se construye en una etapa con herramientas de compilación (necesarias
para `bcrypt` en Alpine) y la etapa final solo contiene Node, las dependencias
de producción, `backend/` y `frontend/`. Los tests de la aplicación siguen
ejecutándose en el equipo anfitrión:

```powershell
cd backend
npm test
```

## CI

El workflow `.github/workflows/ci.yml` construye la imagen en **cada PR** y en
cada push a `main`. GitHub Actions no permite `paths` a nivel de job, así que no
se puede limitar la matriz a los PR que tocan Docker: el coste es una build por
PR. El smoke de portadas corre sobre un volumen nuevo después de construir la
imagen y protege el comportamiento post-merge; el `chown` del arranque rápido
repara el volumen persistente sin borrar datos.

## Solución de problemas

- **Falta `.env`**: `Copy-Item .env.example .env` y ajusta los valores.
- **Puerto ocupado**: define otro `PORT` en `.env` y ejecuta
  `docker compose up -d --wait`.
- **La app no pasa el healthcheck**: revisa `docker compose logs app`; suele ser
  un `SESSION_SECRET` corto o una contraseña de PostgreSQL vacía.
- **`relation "users" does not exist`**: el volumen se creó antes de corregir el
  esquema. Ejecuta `.\scripts\docker.ps1 reset` y vuelve a arrancar.
- **El login no persiste**: con `NODE_ENV=production` sobre HTTP no se emite la
  cookie `Secure`. Usa HTTPS, o `NODE_ENV=development` solo para la demo local.
- **Falla la compilación de `bcrypt`**: la primera etapa instala `python3`,
  `make` y `g++`. Verifica que Docker tenga salida a Internet y vuelve a
  intentar sin caché: `docker compose build --no-cache`.
- **Script bloqueado por ExecutionPolicy**: usa
  `powershell -ExecutionPolicy Bypass -File scripts\docker.ps1 up`.

## Archivos del empaquetado

| Archivo | Propósito |
| --- | --- |
| `backend/Dockerfile` | Build multi-stage de la imagen de producción. |
| `docker-compose.yml` | Servicios `app` y `db`, red, volumen y healthchecks. |
| `.dockerignore` | Contexto de build mínimo y sin secretos locales. |
| `.env.example` | Plantilla de variables para Compose. |
| `docker/initdb/01-schema.sql` | Esquema inicial ejecutado por PostgreSQL. |
| `scripts/docker.ps1` | Utilidades `up`, `down`, `logs`, `psql`, `seed` y `reset`. |
