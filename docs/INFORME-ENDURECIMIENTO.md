# Informe de endurecimiento del backend

Tarea: convertir el Express del proyecto en una configuración de producción
(cabeceras, CSRF, límites, sesión persistente, logs, apagado limpio y errores
centralizados) sin cambiar el contrato de las rutas.

## 1. Archivos

| Acción | Archivo |
| --- | --- |
| Nuevo | `backend/config/env.js` — validación con zod, `config` congelado y errores en español. |
| Nuevo | `backend/lib/logger.js` — pino + pino-http, redacción y `genReqId`. |
| Nuevo | `backend/lib/sessionStore.js` — `connect-pg-simple` o MemoryStore avisado. |
| Nuevo | `backend/middleware/security.js` — helmet/CSP, compresión, cookies y parsers. |
| Nuevo | `backend/middleware/rateLimit.js` — límites global, login, registro y escritura. |
| Nuevo | `backend/middleware/csrf.js` — double-submit cookie y `GET /api/csrf-token`. |
| Nuevo | `backend/middleware/notFound.js` — 404 JSON con `requestId`. |
| Modificado | `backend/app.js` — orden de middlewares y manejador de errores central. |
| Modificado | `backend/server.js` — `http.createServer`, señales y apagado de 10 s. |
| Modificado | `backend/config/db.js` — `DATABASE_URL`, timeouts y log de errores del pool. |
| Modificado | `backend/.env.example` — variables nuevas documentadas. |
| Nuevo | `docs/OPERACION.md` — guía de operación y diagnóstico. |

No se tocaron controladores, servicios, rutas, `package.json`, `package-lock.json`
ni el frontend.

## 2. Orden de middlewares (`backend/app.js`)

1. Configuración segura: `x-powered-by` desactivado y `trust proxy` desde `TRUST_PROXY`.
2. `helmet` (CSP estricta, CORP, referrer policy; HSTS solo en producción).
3. `compression`, `cookie-parser`.
4. `pino-http` (crea `req.log`, `req.id` y la cabecera `X-Request-Id`).
5. Límite global de 300 peticiones / 15 min por IP.
6. `express.json` y `express.urlencoded` con límite de 100 KB.
7. `express-session` (`lm.sid`) y Passport.
8. `GET /api/csrf-token` y guard CSRF global para métodos mutantes.
9. Estáticos `/css`, `/js` y `/assets` con `etag` y `maxAge` (1 día en producción).
10. Rutas de API, límites específicos y 404 JSON para `/api/*`.
11. Páginas HTML y 404 JSON final.
12. Manejador de errores central: respeta `err.status`, loguea con `req.log` y
    responde `{ error, requestId }`; en producción un 5xx responde
    `Error interno del servidor` sin stack.

## 3. CSRF

- `GET /api/csrf-token` responde `{ csrfToken }` y fija la cookie `lm.csrf`
  (`httpOnly`, `SameSite=Lax`, `Secure` en producción, `Cache-Control: no-store`).
- El cliente debe enviar el token en la cabecera `x-csrf-token` en cada `POST`,
  `PUT`, `PATCH` o `DELETE`. La cookie viaja automáticamente con
  `credentials: 'include'`.
- El secreto CSRF se deriva con SHA-256 de `SESSION_SECRET`; no se reutiliza
  directamente.
- `NODE_ENV=test` desactiva la verificación para no romper la suite. Las rutas
  exentas explícitas son `/api/csrf-token`, `/api/health` y el callback de Google.
- Si la cookie quedó atada a un secreto anterior, `/api/csrf-token` la regenera en
  lugar de devolver un 403 permanente.
- Error: `403` con `{ "error": "Token CSRF inválido o ausente", "requestId": "..." }`.

El snippet de integración para `frontend/js/main.js` está en `docs/OPERACION.md`
(sección 5). **El frontend actual todavía no envía el token**, por lo que sus
peticiones mutantes devolverán 403 en desarrollo y producción hasta actualizarlo.

## 4. Sesión y apagado

- `connect-pg-simple` se usa cuando hay `DATABASE_URL` o variables `DB_*`
  configuradas (fuera de test). Crea la tabla `session` si falta y poda cada
  15 minutos.
- Si no hay base en desarrollo o test, cae a `MemoryStore` con un `logger.warn`
  explícito. En producción `server.js` se niega a arrancar sin base configurada.
- Cookie: `lm.sid`, `httpOnly`, `sameSite: 'lax'`, `secure` en producción y
  `maxAge` según `SESSION_TTL_HORAS` (24 h por defecto).
- `SIGINT`/`SIGTERM` cierran el servidor HTTP, cierran el pool con `pool.end()` y
  salen con código 0; a los 10 s fuerzan la salida con código 1.
- `unhandledRejection` y `uncaughtException` se registran como `fatal` y disparan
  el mismo apagado.

## 5. Evidencia

### 5.1 Suite existente

```text
> libreria-magna@1.0.0 test
> node --test

✔ health responde sin base de datos (67.0576ms)
✔ página y assets se sirven desde el mismo origen (40.674ms)
✔ API privada rechaza visitantes (5.675ms)
✔ registro incompleto se valida sin consultar la base (31.583ms)
✔ no habilita origen arbitrario con credenciales (5.6076ms)
ℹ tests 5
ℹ pass 5
ℹ fail 0
```

### 5.2 Carga de la aplicación

```text
$ node -e "process.env.SESSION_SECRET='x'.repeat(32); require('./app'); console.log('app carga OK')"
{"level":40,...,"msg":"Sesiones en MemoryStore: no sobreviven a un reinicio..."}
app carga OK
```

(El shell de Orca exporta `NODE_ENV=production`; con ese valor también carga y
avisa por MemoryStore. En un shell normal el default es `development`.)

### 5.3 Cabeceras de helmet (extracto real de `GET /api/health`)

```text
Content-Security-Policy: default-src 'self';base-uri 'self';font-src 'self' data:;form-action 'self';frame-ancestors 'none';img-src 'self' data: https:;object-src 'none';script-src 'self';script-src-attr 'none';style-src 'self' 'unsafe-inline';connect-src 'self';manifest-src 'self'
Cross-Origin-Resource-Policy: same-origin
Referrer-Policy: strict-origin-when-cross-origin
X-Content-Type-Options: nosniff
X-Frame-Options: SAMEORIGIN
X-Request-Id: 0dff9578-3482-4c14-8f18-aa31a284a045
RateLimit-Policy: 300;w=900
```

En producción se agregan `Strict-Transport-Security: max-age=31536000;
includeSubDomains`, `upgrade-insecure-requests` y `Secure` en las cookies.

### 5.4 403 sin token CSRF

```text
$ curl.exe -X POST -H "Content-Type: application/json" -d "{}" http://127.0.0.1:3105/api/auth/login
{"error":"Token CSRF inválido o ausente","requestId":"6e4bc89f-464b-4754-97c5-3d972b234f23"}
HTTP 403
```

### 5.5 429 en el sexto login fallido

```text
Intento 1 -> HTTP 400
Intento 2 -> HTTP 400
Intento 3 -> HTTP 400
Intento 4 -> HTTP 400
Intento 5 -> HTTP 400
Intento 6 -> HTTP 429

{"error":"Demasiados intentos de inicio de sesión fallidos. Esperá 15 minutos antes de volver a intentar.","requestId":"..."}
```

### 5.6 Otras verificaciones

- JSON malformado con token válido: `400 {"error":"El cuerpo de la solicitud no es JSON válido","requestId":"..."}`.
- Ruta API inexistente: `404 {"error":"Recurso no encontrado","requestId":"..."}`.
- Estáticos: `ETag` presente; `Cache-Control: public, max-age=0` en desarrollo y
  `max-age=86400` en producción.
- Apagado simulado con `SIGINT`: registra “Apagado ordenado iniciado”, cierra HTTP
  y pool, y sale con código 0.
- Configuración inválida: `SESSION_SECRET` corto, Google incompleto y
  `TRUST_PROXY` inválido fallan con mensajes en español y sin imprimir valores.
- Producción sin base: sale con código 1 y mensaje `fatal`.
- CSP verificada en Edge headless: la página responde 200, pero el navegador
  bloquea Bootstrap, Google Fonts, Chart.js/jsPDF y el handler inline.

## 6. Riesgos y pendientes

1. **Frontend y CSRF (bloqueante para escrituras):** `apiFetch` no obtiene ni envía
   `x-csrf-token`. Hasta actualizarlo, login, registro y CRUD devuelven 403.
2. **CSP y CDNs (bloqueante para la UI completa):** las 9 páginas cargan Bootstrap,
   Chart.js, jsPDF y Google Fonts desde CDNs. La CSP estricta pedida bloquea esos
   recursos. Hay que vendorizar las dependencias en `frontend/` o alinear la CSP.
3. **Handlers inline:** `items.html` y `profile.html` usan `onclick`; `script-src-attr
   'none'` los bloquea. Hay 14 atributos `style` inline, permitidos por
   `style-src 'unsafe-inline'`.
4. **Logout:** `authController.logout` limpia `connect.sid`, pero la cookie ahora es
   `lm.sid`. La sesión se destruye igual; conviene corregir el `clearCookie` cuando
   se toque el controlador.
5. **README desactualizado:** la sección “Alcance” sigue diciendo que no hay CSRF,
   límites ni almacén persistente. Debe actualizarse en la tarea de documentación.
6. **Lint:** `npm run lint` falla porque el repo no tiene `eslint.config.js`
   (problema previo, fuera de esta tarea). No se agregó configuración de ESLint.

## 7. No verificado

- Sesiones y CRUD contra PostgreSQL real: no hay PostgreSQL disponible en el
  entorno. Se verificó la carga, la selección de almacén y el arranque, no la
  tabla `session` ni queries reales.
- `SIGTERM` real del sistema operativo en Windows (Windows no entrega señales como
  Linux); el flujo se validó emitiendo `SIGINT` al propio proceso.
- `pino-pretty`: no está instalado, por lo que el logger usa JSON. El código lo
  detecta con `require.resolve` y lo usaría si estuviera presente.
- `unhandledRejection`/`uncaughtException` no se forzaron para no matar el proceso
  de verificación; el handler está implementado y revisado.
