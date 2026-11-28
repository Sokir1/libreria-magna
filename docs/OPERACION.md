# Operación de Librería Magna

Guía para ejecutar, desplegar y diagnosticar el backend endurecido. Los mensajes y
los logs de la aplicación están en español; la configuración inválida detiene el
arranque con un listado de las variables que hay que corregir.

## 1. Requisitos

- Node.js 22 o superior.
- PostgreSQL 9.5 o superior para sesiones persistentes y datos de la aplicación.
- HTTPS en producción (a través de un proxy inverso o un terminador TLS).

```powershell
cd backend
npm ci
Copy-Item .env.example .env
# Editar .env: SESSION_SECRET, conexión a PostgreSQL y NODE_ENV.
npm start
```

La validación de entorno ocurre al importar `config/env.js`, es decir, antes de
abrir el puerto. Si algo falta, el proceso no arranca y muestra qué variable revisar.

## 2. Variables de entorno

| Variable | Obligatoria | Valor por defecto | Descripción |
| --- | --- | --- | --- |
| `NODE_ENV` | No | `development` | `development`, `production` o `test`. Bajo `node --test` se fuerza `test`. |
| `PORT` | No | `3000` | Puerto HTTP (1–65535). |
| `TRUST_PROXY` | No | `false` | `false`, `true`, saltos (`1`), presets (`loopback`, `linklocal`, `uniquelocal`) o lista de IP/CIDR separada por comas. |
| `LOG_LEVEL` | No | `debug` en desarrollo, `info` en producción, `silent` en test | `fatal`, `error`, `warn`, `info`, `debug`, `trace` o `silent`. |
| `SESSION_SECRET` | **Sí** | — | Secreto de firma de sesión y base del secreto CSRF. Mínimo 32 caracteres. |
| `SESSION_TTL_HORAS` | No | `24` | Vida de la cookie de sesión, de 1 a 720 horas. |
| `DATABASE_URL` | No | — | URL completa de PostgreSQL. Tiene prioridad sobre `DB_*`. |
| `DB_HOST` | No | `localhost` | Host de PostgreSQL. |
| `DB_PORT` | No | `5432` | Puerto de PostgreSQL. |
| `DB_USER` | No | `postgres` | Usuario de PostgreSQL. |
| `DB_PASSWORD` | No | vacío | Contraseña de PostgreSQL. |
| `DB_NAME` | No | `libreria_pablito` | Nombre de la base. |
| `GOOGLE_CLIENT_ID` | No | — | Cliente OAuth de Google. Debe configurarse junto con el secreto. |
| `GOOGLE_CLIENT_SECRET` | No | — | Secreto OAuth de Google. Debe configurarse junto con el ID. |

Notas:

- Generar `SESSION_SECRET` con
  `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.
- Cambiar `SESSION_SECRET` invalida las sesiones y los tokens CSRF emitidos.
- Los valores secretos nunca se imprimen en los mensajes de error de configuración.
- En producción el servidor **no arranca sin base de datos configurada**, porque las
  sesiones deben persistir en PostgreSQL.

## 3. Orden de middlewares

```mermaid
flowchart TD
    A[HTTP] --> B[helmet + compression + cookie-parser]
    B --> C[pino-http: req.log y X-Request-Id]
    C --> D[Límite global 300/15 min]
    D --> E[express.json + urlencoded 100 KB]
    E --> F[express-session + Passport]
    F --> G[GET /api/csrf-token]
    G --> H[Guard CSRF en métodos mutantes]
    H --> I[Estáticos con ETag y caché]
    I --> J[Límites de login, registro y escritura]
    J --> K[Rutas /api]
    K --> L[404 JSON /api/*]
    L --> M[Páginas HTML]
    M --> N[404 JSON final]
    N --> O[Manejador de errores central]
```

Las cabeceras de seguridad se aplican incluso a las respuestas de error y a los
archivos estáticos. El manejador central responde `{ error, requestId }`; en
producción no devuelve stack ni mensajes internos de un 5xx.

## 4. Ejecución en producción

1. Serví la aplicación detrás de un proxy inverso con HTTPS (Nginx, Caddy, Traefik).
2. Configurá `NODE_ENV=production`, `DATABASE_URL` (o `DB_*`) y `TRUST_PROXY`.
   - Si el proxy está en la misma máquina: `TRUST_PROXY=loopback`.
   - Si hay exactamente un proxy delante: `TRUST_PROXY=1`.
   - Si la app recibe tráfico directo: `TRUST_PROXY=false`.
3. Verificá que el proxy envíe `X-Forwarded-For` y `X-Forwarded-Proto`.
4. Arrancá con `npm start` (o el gestor de procesos que uses).

En producción la cookie de sesión es `Secure` (`lm.sid`) y `httpOnly`, con
`SameSite=Lax`. Esto exige HTTPS: sobre HTTP el navegador no la guarda y el login no
persiste. La cookie CSRF (`lm.csrf`) también es `Secure`, `httpOnly` y `SameSite=Lax`.

El almacén `connect-pg-simple` crea la tabla `session` al primer uso
(`createTableIfMissing: true`) y poda las sesiones vencidas cada 15 minutos. Si la
base ya existe y preferís crearla a mano:

```sql
CREATE TABLE IF NOT EXISTS "session" (
  "sid" varchar NOT NULL COLLATE "default",
  "sess" json NOT NULL,
  "expire" timestamp(6) NOT NULL,
  CONSTRAINT "session_pkey" PRIMARY KEY ("sid") NOT DEFERRABLE INITIALLY IMMEDIATE
);
CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON "session" ("expire");
```

## 5. CSRF

El backend usa el patrón double-submit cookie con `csrf-csrf`:

1. El cliente hace `GET /api/csrf-token` (con `credentials: 'include'`). El endpoint
   responde `{ csrfToken }` y establece la cookie `lm.csrf` (`httpOnly`).
2. En cada `POST`, `PUT`, `PATCH` o `DELETE`, el cliente envía el token en la
   cabecera `x-csrf-token`. La cookie viaja sola.
3. Si la cookie o la cabecera faltan o no coinciden, el backend responde `403` con
   `{ "error": "Token CSRF inválido o ausente", "requestId": "..." }`.
4. En `NODE_ENV=test` la verificación está desactivada para no alterar la suite. Las
   rutas exentas explícitas son `/api/csrf-token`, `/api/health` y el callback de
   Google.

Ejemplo de cliente:

```js
let csrfToken = null;

async function obtenerTokenCsrf() {
  const respuesta = await fetch('/api/csrf-token', { credentials: 'include' });
  const datos = await respuesta.json();
  csrfToken = datos.csrfToken;
  return csrfToken;
}

async function apiFetch(ruta, opciones = {}) {
  const metodo = (opciones.method || 'GET').toUpperCase();
  const headers = new Headers(opciones.headers || {});

  if (!['GET', 'HEAD', 'OPTIONS'].includes(metodo)) {
    if (!csrfToken) await obtenerTokenCsrf();
    headers.set('x-csrf-token', csrfToken);
  }

  return fetch(`/api${ruta}`, {
    credentials: 'include',
    ...opciones,
    headers,
  });
}
```

Si una petición devuelve `403` con `error: "Token CSRF inválido o ausente"`, el
cliente debe pedir un token nuevo con `GET /api/csrf-token` y reintentar una vez.
Un `403` puede deberse a una cookie vencida, a un cambio de `SESSION_SECRET` o a una
petición hecha sin `credentials: 'include'`.

> **Riesgo de integración:** el frontend actual todavía no llama a
> `/api/csrf-token` ni envía `x-csrf-token`. Hasta que se actualice `frontend/js/main.js`
> (`apiFetch`), las operaciones de escritura (`login`, `register`, `logout`, CRUD de
> libros, cambios de rol) responderán `403` en desarrollo y producción. La suite no se
> ve afectada porque corre en modo test.

## 6. Límites de peticiones

| Ámbito | Límite | Ventana | Detalle |
| --- | --- | --- | --- |
| Global | 300 por IP | 15 min | Aplica a todas las rutas, incluidas páginas y estáticos. |
| Login | 5 intentos fallidos | 15 min | `skipSuccessfulRequests`: los logins exitosos no consumen cupo. |
| Registro | 10 por IP | 1 hora | — |
| Escritura de libros | 60 por IP | 15 min | Solo `POST`, `PUT` y `DELETE` sobre `/api/books`. |

Las respuestas `429` incluyen `{ error, requestId }`, cabeceras `RateLimit-*` y
`Retry-After` (en segundos). En `NODE_ENV=test` los límites se desactivan.

### Qué hacer ante un 429

- Esperar el tiempo indicado por `Retry-After` o `RateLimit-Reset`.
- Si todas las peticiones de una red comparten el mismo límite, revisar
  `TRUST_PROXY`: con un proxy mal configurado todas las IP se ven iguales.
- Para un cliente legítimo bloqueado, reiniciar el proceso limpia los contadores en
  memoria; en un despliegue multi-instancia conviene un almacén compartido.

## 7. Logs

`pino` emite JSON a stdout; `pino-http` agrega una línea por petición con
`req.id`, método, ruta, estado y tiempo de respuesta. Cada respuesta incluye la
cabecera `X-Request-Id`, y los errores del manejador central incluyen ese mismo
`requestId` en el cuerpo, lo que permite correlacionar un error visible con su log.

- `LOG_LEVEL=debug` en desarrollo y `info` en producción.
- Se redactan `cookie`, `authorization`, `set-cookie`, `req.body.password` y el token
  CSRF.
- Si `pino-pretty` está instalado, en desarrollo los logs se muestran legibles; si no,
  se emite JSON (también válido). `pino-pretty` no es una dependencia del proyecto.
- `/api/health` y los estáticos no generan línea de acceso para no inundar los logs.

Ejemplos útiles en PowerShell:

```powershell
# Ver errores 5xx
Get-Content backend\server.log | Select-String '"level":50'

# Seguir un requestId concreto
Get-Content backend\server.log | Select-String 'e2ee0e07-07a5-448f-bb7c-a66e5dacc5d6'

# Cambiar el nivel sin tocar código
$env:LOG_LEVEL = 'debug'; npm start
```

## 8. Healthcheck

```powershell
curl.exe -i http://localhost:3000/api/health
# HTTP/1.1 200 OK
# { "status": "ok" }
```

El endpoint es intencionalmente liviano: no consulta la base. Para un chequeo de
disponibilidad de PostgreSQL, el orquestador debe usar una consulta propia o el
monitoreo del servidor de base de datos. En Docker/Kubernetes usá
`GET /api/health` como liveness y readiness básico.

## 9. Apagado limpio

`server.js` crea un servidor HTTP explícito y escucha `SIGINT` y `SIGTERM`:

1. Deja de aceptar conexiones y cierra las conexiones inactivas.
2. Espera a que terminen las peticiones en curso.
3. Cierra el pool de PostgreSQL con `pool.end()`.
4. Sale con código 0. Si a los 10 segundos no terminó, registra el problema y sale
   con código 1.

`unhandledRejection` y `uncaughtException` se registran como `fatal` y disparan el
mismo apagado ordenado. En Windows, el envío de señales desde otro proceso está
limitado; en Linux/Docker `docker stop` envía `SIGTERM` y el flujo funciona normal.

## 10. Riesgos conocidos y pendientes

- **CSP vs. CDNs (bloqueante para la UI actual):** las páginas cargan Bootstrap
  (CSS y JS), Chart.js, jsPDF, `jspdf-autotable` y Google Fonts desde CDNs. La CSP
  estricta (`script-src 'self'`, `style-src 'self' 'unsafe-inline'`,
  `font-src 'self' data:`) bloquea esos recursos. Verificado en Edge: la página
  responde 200, pero el navegador rechaza Bootstrap, Chart.js, jsPDF y las fuentes
  externas; el CSS local mantiene parte del aspecto, aunque la navegación queda
  desarmada y los gráficos, modales y exportación a PDF dejan de funcionar. Hay que
  vendorizar esas dependencias en `frontend/` (o alinear la CSP con los CDNs) antes
  de desplegar.
- **Handlers inline:** `items.html` y `profile.html` usan `onclick`, y hay 14 atributos
  `style` inline. `script-src-attr 'none'` bloquea los `onclick`; los estilos inline
  sí están permitidos por `style-src 'unsafe-inline'`.
- **Logout:** `authController.logout` limpia la cookie `connect.sid`, pero la cookie de
  sesión ahora se llama `lm.sid`. La sesión se destruye en el servidor y el logout
  funciona, pero conviene actualizar el `clearCookie` del controlador para dejar de
  arrastrar una cookie vencida.
- **Frontend y CSRF:** ver la nota de la sección 5; es el cambio de integración más
  importante antes de desplegar.
