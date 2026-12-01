# Runbook de operación de Librería Magna

Guía práctica para diagnosticar y resolver incidentes del backend endurecido.
Complementa [OPERACION.md](OPERACION.md), que describe la configuración y el
diseño operativo, y [ARCHITECTURE.md](ARCHITECTURE.md), que explica las capas y
las decisiones. Este documento se concentra en lo que hay que hacer durante un
incidente: qué mirar, qué comando ejecutar y cuándo escalar.

Los ejemplos usan PowerShell y la base `libreria_pablito`. Si trabajás con otro
nombre, otro usuario o Docker Compose, ajustá la conexión. **Ningún comando de
borrado o de migración debe ejecutarse sin una copia de respaldo y sin confirmar
la base de destino.**

## 1. Acceso y comandos base

### 1.1 Arranque local

```powershell
cd backend
npm ci
Copy-Item .env.example .env
# Editá .env: SESSION_SECRET, DATABASE_URL o DB_*, NODE_ENV.
npm start
```

La validación de `backend/config/env.js` ocurre antes de abrir el puerto. Si
falta `SESSION_SECRET` o es más corto que 32 caracteres, el proceso no arranca y
enumera las variables a corregir. En producción, `backend/server.js` también
rechaza el arranque si no hay base configurada, porque las sesiones deben
persistir.

### 1.2 Conectarse a PostgreSQL

Con un cliente local:

```powershell
$env:PGPASSWORD = 'la-clave'
psql -h localhost -p 5432 -U postgres -d libreria_pablito
```

Con Docker Compose:

```powershell
docker compose exec db psql -U postgres -d libreria_pablito
```

Dentro de `psql`, `\dt` lista las tablas, `\d "session"` describe la tabla de
sesiones y `\df` lista funciones. Para salir, `\q`.

### 1.3 Logs

`pino` escribe JSON a stdout y `pino-http` agrega una línea por petición con
`req.id`, método, ruta, estado y duración. La respuesta lleva `X-Request-Id`; el
manejador de errores incluye el mismo valor como `requestId`.

```powershell
# Errores 5xx
Get-Content backend\server.log | Select-String '"level":50'

# Advertencias (incluye 4xx y fallos de auditoría)
Get-Content backend\server.log | Select-String '"level":40'

# Seguir un requestId concreto
Get-Content backend\server.log | Select-String 'e2ee0e07-07a5-448f-bb7c-a66e5dacc5d6'

# Subir el nivel sin tocar código
$env:LOG_LEVEL = 'debug'; npm start
```

`/api/health` y los estáticos no generan línea de acceso para no inundar el log.
`/api/ready` sí genera una línea por sonda; si el orquestador sondea cada 10
segundos, es normal ver ese volumen.

### 1.4 Comprobaciones rápidas

```powershell
curl.exe -i http://localhost:3000/api/health
curl.exe -i http://localhost:3000/api/ready
Get-NetTCPConnection -LocalPort 3000 -State Listen
```

En producción, usá HTTPS y el nombre de host reales. Sobre HTTP la cookie
`Secure` no se guarda y el login no persiste.

## 2. Sesiones en PostgreSQL

### 2.1 Cómo funciona

`backend/lib/sessionStore.js` configura `express-session` con
`connect-pg-simple` siempre que hay una base configurada (incluidas las pruebas
de integración con `DATABASE_URL`/`TEST_DATABASE_URL`):

- cookie `lm.sid`, `httpOnly`, `SameSite=Lax`, `Secure` en producción y
  `SESSION_TTL_HORAS` (24 por defecto);
- tabla `session` creada automáticamente con `createTableIfMissing: true`;
- poda de sesiones vencidas cada 15 minutos (`pruneSessionInterval`), con
  `errorLog` hacia el logger;
- `MemoryStore` solo como respaldo local avisado. En producción `server.js` no
  permite arrancar sin base.

La estructura que crea `connect-pg-simple` es:

```sql
CREATE TABLE IF NOT EXISTS "session" (
  "sid" varchar NOT NULL COLLATE "default",
  "sess" json NOT NULL,
  "expire" timestamp(6) NOT NULL,
  CONSTRAINT "session_pkey" PRIMARY KEY ("sid") NOT DEFERRABLE INITIALLY IMMEDIATE
);
CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON "session" ("expire");
```

El contenido útil de `sess` para diagnóstico es `sess->'user'`, con `id`, `name`,
`email` y `role` copiados por el controlador de autenticación.

### 2.2 Diagnóstico de la tabla `session`

```sql
-- Volumen y vencimientos
SELECT count(*) AS total,
       count(*) FILTER (WHERE expire < now()) AS vencidas,
       min(expire) AS vence_antes,
       max(expire) AS vence_despues
FROM "session";

-- Tamaño total (datos + índices + TOAST)
SELECT pg_size_pretty(pg_total_relation_size('session')) AS tamano;

-- Sesiones por usuario (las que más espacio ocupan)
SELECT sess->'user'->>'id' AS user_id,
       sess->'user'->>'email' AS email,
       count(*) AS sesiones
FROM "session"
GROUP BY 1, 2
ORDER BY 3 DESC
LIMIT 20;

-- Índices de la tabla
SELECT indexname, indexdef
FROM pg_indexes
WHERE tablename = 'session';

-- Actividad de vaciado automático
SELECT n_live_tup, n_dead_tup, last_autovacuum, last_autoanalyze
FROM pg_stat_user_tables
WHERE relname = 'session';
```

Señales de problema:

| Señal | Interpretación | Acción |
| --- | --- | --- |
| `vencidas` alto y `vence_antes` muy viejo | La poda no está corriendo o falla. | Revisar logs `Error en el almacén de sesiones`, conexión a la base y el intervalo de poda. |
| La tabla crece sin bajar | Sesiones válidas acumuladas o poda fallando. | Revisar TTL, usuarios y errores; limpiar vencidas y hacer `VACUUM`. |
| No existe `IDX_session_expire` | La tabla se creó a mano o una migración la perdió. | Crear el índice (ver abajo). |
| `n_dead_tup` alto | Filas borradas esperando `VACUUM`. | `VACUUM (ANALYZE) "session";` |
| La tabla no existe | La app nunca usó el almacén o la base es nueva. | Verificar que la app arrancó con base configurada; `\d "session"`. |

Si falta el índice:

```sql
CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON "session" ("expire");
```

### 2.3 Limpieza segura

La poda automática es la vía normal. Para una limpieza manual, hacela en una
transacción corta y evitá bloquear toda la tabla con un `DELETE` gigante:

```sql
BEGIN;
DELETE FROM "session" WHERE expire < now();
COMMIT;

-- VACUUM no puede ejecutarse dentro de una transacción.
VACUUM (ANALYZE) "session";
```

Si hay millones de filas vencidas, borrá por lotes para no mantener un bloqueo
largo:

```sql
WITH vencidas AS (
  SELECT sid
  FROM "session"
  WHERE expire < now()
  LIMIT 10000
)
DELETE FROM "session" s
USING vencidas v
WHERE s.sid = v.sid;
```

Repetí el bloque hasta que afecte a `0` filas y después ejecutá
`VACUUM (ANALYZE) "session";`. No uses `TRUNCATE` para una limpieza rutinaria:
borra también las sesiones válidas y expulsa a todas las personas. `TRUNCATE` es
la última opción de una revocación masiva (sección 4.4).

Comprobá la zona horaria si los vencimientos no coinciden con lo esperado:

```sql
SHOW timezone;
SELECT now(), CURRENT_TIMESTAMP;
```

`expire` se guarda como `timestamp`; la comparación con `now()` usa la zona
horaria de la sesión de PostgreSQL. Si el servidor de base y la aplicación
trabajan con husos distintos, documentá el huso y usá el mismo en las consultas.

### 2.4 Agotamiento del pool de PostgreSQL

`backend/config/db.js` crea un único `Pool` con:

| Opción | Valor |
| --- | --- |
| `max` | 10 conexiones por proceso |
| `idleTimeoutMillis` | 30 000 ms |
| `connectionTimeoutMillis` | 10 000 ms |

No hay variable de entorno para estos valores: se cambian en el código y se
reinicia el proceso. Cada servicio pide conexiones con `getPool().query(...)`; la
revalidación de usuario de cada petición protegida (ADR 0007), la poda de
sesiones y `/api/ready` compiten por ese mismo pool.

Síntomas:

- peticiones lentas y luego `500` con un error de tiempo de espera de conexión en
  el log (mensaje típico de `pg`: `timeout exceeded when trying to connect`);
- `/api/ready` en `503` aunque `psql` sí conecte con una conexión aislada;
- aumento de latencia en `/api/books` o en login;
- el log `Error inesperado en una conexión del pool de PostgreSQL` aparece si una
  conexión inactiva se pierde (no tumba el proceso).

Diagnóstico en PostgreSQL:

```sql
-- Conexiones por base, usuario y estado
SELECT datname, usename, state, count(*) AS conexiones
FROM pg_stat_activity
GROUP BY 1, 2, 3
ORDER BY 4 DESC;

-- Consultas activas o en espera, con su duración
SELECT pid,
       usename,
       client_addr,
       state,
       wait_event_type,
       wait_event,
       now() - query_start AS duracion,
       left(query, 120) AS consulta
FROM pg_stat_activity
WHERE datname = current_database()
  AND state <> 'idle'
ORDER BY duracion DESC NULLS LAST;

-- Uso global frente al máximo del servidor
SELECT (SELECT count(*) FROM pg_stat_activity) AS conexiones_actuales,
       current_setting('max_connections')::int AS maximo;

-- Bloqueos: quién espera y quién bloquea
SELECT a.pid AS bloqueado,
       pg_blocking_pids(a.pid) AS bloqueantes,
       a.state,
       now() - a.query_start AS espera,
       left(a.query, 100) AS consulta
FROM pg_stat_activity a
WHERE cardinality(pg_blocking_pids(a.pid)) > 0;
```

Qué hacer:

1. Identificá la consulta o transacción que retiene la conexión. Un `idle in
   transaction` es tan problemático como una consulta activa.
2. Si es una consulta tuya y se puede cancelar:
   `SELECT pg_cancel_backend(<pid>);`. Si la conexión quedó colgada,
   `SELECT pg_terminate_backend(<pid>);` como último recurso; verificá que no sea
   una conexión de otro sistema antes.
3. Si el problema es una fuga de conexiones de la aplicación, reiniciá el proceso
   con el apagado ordenado (sección 7). `server.js` cierra el pool con
   `pool.end()`.
4. Revisá que las operaciones que piden un cliente lo liberen siempre. La
   importación de libros usa `pool.connect()`, `BEGIN`/`COMMIT`/`ROLLBACK` y
   `cliente.release()` en `finally`; una excepción en ese flujo no debe dejar la
   conexión tomada.
5. Si el límite de 10 es insuficiente de forma sostenida, cambiá
   `OPCIONES_COMUNES` y reiniciá. No subas `max_connections` del servidor sin
   revisar memoria y sin considerar PgBouncer; un pool por instancia se
   multiplica con las réplicas.
6. Si el incidente coincide con muchas peticiones no autenticadas o con fuerza
   bruta, revisá la sección 4: el limitador y la revalidación también consumen
   base.

## 3. Sondas: liveness, readiness y métricas

### 3.1 Qué comprueba cada endpoint

| Endpoint | Tipo | Comprueba | Respuestas | Autenticación |
| --- | --- | --- | --- | --- |
| `GET /api/health` | Liveness | Que el proceso Express atiende HTTP. No consulta PostgreSQL. | `200 { "status": "ok" }` | Ninguna |
| `GET /api/ready` | Readiness | Que PostgreSQL responde con `SELECT 1`. | `200 { "status": "ready", "database": "up" }` o `503 { "status": "not_ready", "database": "down" }` | Ninguna |
| `GET /api/metrics` | Observabilidad | Estado interno y contadores HTTP; con sesión admin revalida el rol en PostgreSQL antes de responder. | `200` texto Prometheus, `401` sin credenciales, `403` con sesión no admin | Sesión `admin` o `METRICS_TOKEN` |

`/api/health` es el liveness que debe usar Docker/Kubernetes. `/api/ready` es la
readiness: si PostgreSQL no responde, el orquestador deja de enviar tráfico a esa
instancia sin reiniciar el proceso. No uses `/api/ready` como liveness: una caída
de base reiniciaría un proceso sano en bucle. No uses `/api/health` como
readiness: enviaría tráfico a una instancia que no puede consultar la base.

```powershell
curl.exe -i http://localhost:3000/api/health
curl.exe -i http://localhost:3000/api/ready

$env:METRICS_TOKEN = 'un-token-largo-y-aleatorio'
curl.exe -i -H "Authorization: Bearer $env:METRICS_TOKEN" http://localhost:3000/api/metrics
```

El readiness no devuelve el error interno de PostgreSQL; el detalle queda en el
log con el `requestId` de la sonda.

### 3.2 Configurar sondas en Kubernetes o un balanceador

Ejemplo de manifiesto:

```yaml
livenessProbe:
  httpGet:
    path: /api/health
    port: 3000
  initialDelaySeconds: 10
  periodSeconds: 10
  timeoutSeconds: 2
  failureThreshold: 3
readinessProbe:
  httpGet:
    path: /api/ready
    port: 3000
  initialDelaySeconds: 5
  periodSeconds: 10
  timeoutSeconds: 3
  failureThreshold: 3
```

Recomendaciones:

- Un período de 10 a 30 segundos alcanza. No sondees `/api/ready` cada segundo:
  cada sonda hace `SELECT 1` y compite por el pool de 10 conexiones.
- El balanceador o el service manager debe usar readiness, no health, para
  decidir si envía tráfico.
- En Docker Compose, el `healthcheck` del servicio `app` usa `/api/health`
  (`docker-compose.yml`); es un chequeo de liveness/arranque. Para una espera que
  dependa de la base, agregá un chequeo externo con `/api/ready` o usá el
  `healthcheck` del servicio `db` con `pg_isready`.
- Si hay varias réplicas, cada una tiene su propia sonda y su propio pool. La
  readiness no comparte estado entre réplicas.

### 3.3 Prometheus y `/api/metrics`

El endpoint está cerrado por defecto. Se habilita de una de dos formas:

1. **Sesión de administrador:** la cookie `lm.sid` debe pertenecer a una cuenta
   con rol `admin`. El rol se revalida en PostgreSQL en cada scrape (ADR 0007),
   así que una degradación rige de inmediato sin esperar a que venza la cookie.
2. **Token de scraping:** si `METRICS_TOKEN` está definido, se acepta
   `Authorization: Bearer <token>` o `x-metrics-token: <token>`. El token se
   compara en tiempo constante y no se registra en logs.

Si `METRICS_TOKEN` no está configurado, solo funciona la sesión de administrador.
Para habilitar el scraping:

```powershell
# Generá un valor largo y aleatorio y definilo en el entorno del servidor.
$env:METRICS_TOKEN = 'un-token-largo-y-aleatorio'
npm start
```

El token se lee al arrancar; rotarlo exige reiniciar la aplicación y actualizar
la configuración de Prometheus. No lo pongas en la URL ni en un repositorio.

Ejemplo de `scrape_configs`:

```yaml
scrape_configs:
  - job_name: libreria-magna
    metrics_path: /api/metrics
    scheme: https
    authorization:
      type: Bearer
      credentials_file: /etc/prometheus/libreria-magna-token
    static_configs:
      - targets: ['libreria-magna.example.com:3000']
```

El archivo de credenciales debe tener permisos restringidos. Si preferís la
cabecera alternativa, `headers: { x-metrics-token: ... }` funciona, pero el
archivo de token es más fácil de rotar sin editar el YAML.

Métricas disponibles:

| Métrica | Tipo | Uso |
| --- | --- | --- |
| `process_uptime_seconds` | gauge | Detectar reinicios inesperados. |
| `process_resident_memory_bytes` | gauge | Seguir consumo de memoria; no sumar entre réplicas. |
| `http_requests_total` | counter | Tasa por método, ruta y estado. |
| `http_request_duration_seconds` | histogram | Latencia p50/p95/p99 con `histogram_quantile`. |

La etiqueta `route` usa el patrón de Express (`/api/books/:id`), no la URL
concreta; las peticiones sin ruta se agrupan en `unmatched`. Las series viven en
memoria del proceso y se pierden al reiniciar; no hay agregación entre réplicas.

Consultas útiles:

```promql
# Proporción de 5xx
sum(rate(http_requests_total{status=~"5.."}[5m]))
  / clamp_min(sum(rate(http_requests_total[5m])), 1)

# p95 de latencia
histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket[5m])) by (le))

# Tasa de 429
sum(rate(http_requests_total{status="429"}[5m]))

# Memoria residente en MiB
process_resident_memory_bytes / 1024 / 1024
```

Alertas mínimas sugeridas: `up{job="libreria-magna"} == 0` durante 2 minutos;
proporción de 5xx mayor que 5 % durante 5 minutos; p95 por encima del umbral
acordado; 429 sostenido; memoria creciendo sin estabilizar. Para la base y el
pool, usá un exportador de PostgreSQL (`postgres_exporter`) o las consultas de la
sección 2.4; las métricas de la aplicación no incluyen el pool.

`/api/metrics` se monta después del limitador global de 300 peticiones cada
15 minutos. Un scrape cada 15–30 segundos está muy por debajo del cupo; si hay
muchos raspadores, pruebas de carga o sondas agresivas, el scrape también puede
recibir `429`.

### 3.4 Diagnóstico de las sondas

- **`/api/health` responde `200` y `/api/ready` responde `503`.** Es el caso
  esperado cuando la base no responde. Revisá `pg_isready`, credenciales,
  `pg_stat_activity`, logs de conexión y si el pool está agotado. No reinicies la
  aplicación solo por esto; corregí la base o el pool.
- **Ambos fallan o el proceso no escucha.** Revisá el arranque, `SESSION_SECRET`,
  puerto ocupado, logs `fatal` y el healthcheck del contenedor.
- **`/api/ready` funciona con `psql` pero falla desde la app.** Compará host,
  puerto, usuario, base y SSL; en Docker, que la app use `DB_HOST=db`, no
  `localhost`.
- **`/api/metrics` responde `401`.** No hay sesión ni token válido. Si esperabas
  usar token, verificá `METRICS_TOKEN` y reiniciá tras cambiarlo. La cabecera
  `WWW-Authenticate: Bearer realm="metrics"` aparece cuando hay token configurado.
- **`/api/metrics` responde `403`.** Hay sesión, pero el rol actual no es `admin`;
  la revalidación de ADR 0007 lee el rol de PostgreSQL.
- **El scrape responde `200` pero no aparecen series.** Todavía no hubo
  peticiones o el scrape empezó después de un reinicio; hacé una petición a
  `/api/health` y volvé a raspar.
- **Cambiaste `METRICS_TOKEN` y el scrape sigue en `401`.** El proceso conserva
  la configuración anterior; reiniciá y actualizá el archivo de Prometheus.

## 4. Límites, fuerza bruta y revocación de sesiones

### 4.1 Límites vigentes

`backend/middleware/rateLimit.js` define:

| Ámbito | Límite | Ventana | Detalle |
| --- | ---: | --- | --- |
| Global | 300 por IP | 15 min | Rutas de API (exime páginas HTML, estáticos y `GET /api/books/:id/cover`). |
| Login | 5 intentos fallidos | 15 min | `skipSuccessfulRequests`: un login exitoso no consume cupo. |
| Registro | 10 por IP | 1 hora | — |
| Escritura de libros | 60 por IP | 15 min | Solo `POST`, `PUT` y `DELETE` sobre `/api/books`. |

Las respuestas `429` incluyen `{ error, requestId }`, cabeceras `RateLimit-*` y,
cuando corresponde, `Retry-After` en segundos. En `NODE_ENV=test` los límites se
desactivan; nunca uses `test` en producción. Los contadores son en memoria del
proceso: no se comparten entre réplicas y se reinician al reiniciar.

### 4.2 Triage de un `429`

1. Confirmá el estado y las cabeceras de la petición que devolvió `429` (o de
   una sonda equivalente que pase por el limitador global):

   ```powershell
   curl.exe -i http://localhost:3000/api/health
   ```

   Buscá `429`, `RateLimit-*`, `Retry-After` y el `requestId`.
2. Identificá el limitador por el mensaje del cuerpo:
   - «Demasiadas solicitudes desde esta dirección»: global;
   - «Demasiados intentos de inicio de sesión fallidos»: login;
   - «Demasiados registros desde esta dirección»: registro;
   - «Demasiadas operaciones sobre libros»: escritura.
3. Diferenciá `429` de `401`/`403`. Un `401` es falta de sesión o credenciales
   incorrectas; un `403` es rol insuficiente o CSRF inválido; un `429` es límite
   de frecuencia.
4. Revisá `TRUST_PROXY`. Si la aplicación está detrás de un proxy y
   `TRUST_PROXY=false`, todas las peticiones parecen venir de la misma IP y un
   solo usuario puede agotar el límite de todos. Configurá el valor correcto
   (`loopback`, `1` o la lista de IPs) y reiniciá.
5. Para un cliente legítimo bloqueado, esperá el `Retry-After` o reiniciá el
   proceso (limpia contadores en memoria). Reiniciar afecta a todos los clientes
   de esa instancia y no corrige un ataque distribuido.
6. No hay una lista blanca ni un botón de desbloqueo. Si el bloqueo es un falso
   positivo por proxy, la corrección es `TRUST_PROXY` y la topología, no bajar el
   límite.

### 4.3 Investigación de fuerza bruta

El límite de login es por IP, no por cuenta. Un ataque distribuido puede probar
muchas contraseñas para un correo desde muchas IPs sin llegar a los 5 intentos
por IP. La auditoría ayuda a verlo:

```sql
-- Intentos fallidos por minuto e IP en la última hora
SELECT date_trunc('minute', created_at) AS minuto,
       ip_address,
       count(*) AS intentos
FROM audit_logs
WHERE action = 'AUTH_LOGIN_FAILED'
  AND created_at >= now() - interval '1 hour'
GROUP BY 1, 2
ORDER BY 1 DESC, 3 DESC;

-- Correos más atacados en las últimas 24 horas
SELECT metadata->>'email' AS email,
       count(*) AS intentos,
       count(DISTINCT ip_address) AS ips
FROM audit_logs
WHERE action = 'AUTH_LOGIN_FAILED'
  AND created_at >= now() - interval '24 hours'
GROUP BY 1
ORDER BY 2 DESC
LIMIT 20;

-- Logins exitosos recientes (para detectar un acierto después de la ráfaga)
SELECT actor_user_id, metadata->>'email' AS email, ip_address, created_at
FROM audit_logs
WHERE action = 'AUTH_LOGIN'
ORDER BY created_at DESC
LIMIT 50;
```

Puntos importantes:

- Un `429` del limitador ocurre **antes** del controlador: no genera un evento
  `AUTH_LOGIN_FAILED`. Para contar esos intentos, revisá los logs de acceso del
  proxy inverso o los logs de `pino` con estado `429`.
- Los `AUTH_LOGIN_FAILED` se registran cuando la petición llega al controlador
  (credenciales incorrectas o correo inexistente). El mensaje de respuesta es el
  mismo en ambos casos; no cambies eso.
- Si hay un login exitoso desde una IP desconocida después de una ráfaga,
  tratálo como posible compromiso: revocá sesiones (sección 4.4) y cambiá la
  contraseña por el procedimiento administrativo que corresponda. No hay
  recuperación de contraseña automática.
- No hay bloqueo por cuenta ni MFA. Un ataque lento y distribuido requiere WAF,
  reglas en el proxy o una decisión de producto; no lo resuelve este limitador.

### 4.4 Revocación de sesiones de emergencia

Las sesiones viven en PostgreSQL; un `DELETE` en `session` las invalida para
todas las instancias que compartan la base. La cookie sigue en el navegador, pero
la próxima petición no encuentra la sesión y responde `401`.

Investigar antes de borrar:

```sql
-- Sesiones de una persona por id
SELECT sid, sess->'user'->>'id' AS user_id,
       sess->'user'->>'email' AS email, expire
FROM "session"
WHERE sess->'user'->>'id' = '42';

-- Sesiones de una persona por correo
SELECT sid, sess->'user'->>'email' AS email, expire
FROM "session"
WHERE sess->'user'->>'email' = 'persona@example.com';
```

Revocar una cuenta:

```sql
BEGIN;
DELETE FROM "session" WHERE sess->'user'->>'id' = '42';
COMMIT;
```

O por correo:

```sql
DELETE FROM "session" WHERE sess->'user'->>'email' = 'persona@example.com';
```

Revocar todas las sesiones (por ejemplo, tras una rotación de secreto o una
sospecha de compromiso masivo):

```sql
-- Rápido, pero bloquea brevemente la tabla y expulsa a todo el mundo.
TRUNCATE TABLE "session";
```

Si preferís no bloquear, usá `DELETE FROM "session";` y luego
`VACUUM (ANALYZE) "session";`. Verificá el resultado:

```sql
SELECT count(*) FROM "session";
```

Consideraciones:

- La revocación no cancela una petición que ya está en curso; la siguiente
  petición de ese cliente recibe `401`.
- Un cambio de rol ya rige de inmediato por la revalidación de ADR 0007; no hace
  falta revocar sesiones por un cambio de rol. Sí conviene revocar si la cuenta
  fue comprometida o eliminada.
- Si eliminás una cuenta con `DELETE FROM users`, las sesiones asociadas quedan
  en la tabla hasta que el middleware las detecta o la poda las borra. Para una
  respuesta inmediata, borrá también sus filas de `session`.
- En desarrollo con `MemoryStore` (sin base configurada), `DELETE` no aplica:
  reiniciá el proceso para perder las sesiones.
- Rotar `SESSION_SECRET` invalida todas las sesiones y todos los tokens CSRF, pero
  requiere reiniciar **todas** las instancias. Es más drástico que borrar filas y
  debe comunicarse a las personas usuarias.
- Después de una revocación masiva, las personas deben volver a iniciar sesión.
  Los eventos de auditoría no se borran; las sesiones no son evidencia histórica.

Checklist de revocación:

1. Confirmá la identidad y el alcance (una cuenta, un conjunto o todas).
2. Registrá la hora, el motivo y el `requestId` o consulta que originó la acción.
3. Ejecutá el `DELETE`/`TRUNCATE` en una transacción cuando corresponda.
4. Verificá `SELECT count(*)` y que las filas de la persona ya no estén.
5. Revisá `audit_logs` de los últimos minutos y los logs de acceso.
6. Comunicá el cierre de sesión y el cambio de credenciales si hubo compromiso.
7. Si la causa fue un rol, confirmá que el rol actual en `users` es el correcto.

### 4.5 Cuenta local que intenta entrar con Google

Google solo se vincula a cuentas creadas por el propio flujo de Google (marca
`GOOGLE_AUTH_NO_PASSWORD` en `users.password`). Si el correo ya tiene una cuenta
local con contraseña, el callback rechaza la autenticación y redirige a
`/login.html?error=google`; no se crea ni se modifica ninguna cuenta.

Precondiciones del flujo:

- `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` configuradas juntas; si falta una,
  la aplicación no arranca (validación de `config/env.js`) y sin ninguna el botón
  de Google responde `503`.
- En Google Cloud, el `redirect_uri` autorizado debe ser
  `<origen>/api/auth/google/callback` sobre el origen público real (HTTPS en
  producción).
- El flujo usa `state` guardado en la sesión. Un callback sin `state` o con un
  valor de otra sesión falla con `?error=google`; no lo reintentes con una URL
  vieja, volvé a iniciar el flujo desde `/login.html`.

Recuperación de la persona con cuenta local:

1. Que entre con su contraseña: el rechazo de Google es deliberado y no bloquea
   el login local.
2. Si olvidó la clave, no hay recuperación automática: un administrador
   restablece el hash por SQL con un hash bcrypt nuevo y le comunica una clave
   temporal, que la persona cambia desde su perfil.
   ```sql
   -- Generá el hash con: node -e "console.log(require('bcrypt').hashSync('temporal', 12))"
   UPDATE users SET password = '$2b$12$…'
   WHERE email = 'persona@example.com' AND password <> 'GOOGLE_AUTH_NO_PASSWORD';
   ```
   El `AND` evita convertir por error en cuenta local una cuenta de Google.
3. No hay endpoint para migrar una cuenta local al flujo de Google. Si el dueño
   lo necesita, se decide como cambio de producto (hoy implicaría recrear la
   cuenta y mover los datos a mano).

## 5. Migraciones SQL seguras

### 5.1 Inventario y orden

| Archivo | Propósito | Idempotente |
| --- | --- | --- |
| `backend/database/database.sql` | Esquema completo para una base nueva. | Sí |
| `backend/database/migrations/001_indices_y_restricciones.sql` | Normaliza datos legados, agrega defaults, `NOT NULL`, `CHECK` e índices. | Sí |
| `backend/database/migrations/002_alinear_usuarios_y_auditoria.sql` | Ensancha `users.name`/`users.email` y crea `audit_logs` con sus índices. | Sí |

No hay una tabla de versiones de migraciones en producción: la lista aplicada se
deduce del esquema. La suite de integración usa `integracion_esquema` solo en su
base de pruebas (`backend/test/support/db.js`), no es un mecanismo de despliegue.
Aplicá los archivos en orden numérico con `psql`; cada uno abre y cierra su
propia transacción. No uses `psql --single-transaction` con estos archivos, porque
ya contienen `BEGIN`/`COMMIT`.

En Docker, `docker/initdb/01-schema.sql` solo se ejecuta al crear el volumen. Es
una copia completa del esquema v3 (incluye `audit_logs` y los límites 120/254),
así que un volumen nuevo no necesita `001`/`002`. Un volumen existente **no**
recibe las migraciones nuevas automáticamente; hay que aplicarlas a mano.

### 5.2 Antes de migrar

1. **Respaldo completo** y verificación de que se puede restaurar:

   ```powershell
   New-Item -ItemType Directory -Force .\backups | Out-Null
   $marca = Get-Date -Format 'yyyyMMdd_HHmmss'
   $env:PGPASSWORD = 'la-clave'
   pg_dump -h localhost -p 5432 -U postgres -d libreria_pablito `
     -Fc -f ".\backups\libreria_pablito_$marca.dump"
   pg_restore -l ".\backups\libreria_pablito_$marca.dump" > ".\backups\contenido_$marca.txt"
   ```

   En Docker, evitá redirigir binario con `>` en PowerShell 5.1 (puede corromper
   la codificación). Hacé el dump dentro del contenedor y copialo:

   ```powershell
   docker compose exec -T db pg_dump -U postgres -d libreria_pablito -Fc -f /tmp/backup.dump
   docker compose cp db:/tmp/backup.dump .\backups\libreria_pablito.dump
   ```

2. **Probá la restauración** en una base descartable antes de tocar producción:

   ```powershell
   createdb -h localhost -U postgres libreria_restore
   pg_restore -h localhost -U postgres -d libreria_restore .\backups\libreria_pablito.dump
   ```

3. **Revisá los datos que la migración va a tocar**:

   ```sql
   SELECT version();
   SELECT max(char_length(name)) AS max_name,
          max(char_length(email)) AS max_email
   FROM users;
   SELECT count(*) FROM users WHERE email <> lower(email);
   SELECT count(*) FROM users WHERE role IS NULL;
   SELECT count(*) FROM books WHERE rating IS NULL OR rating NOT BETWEEN 0 AND 5;
   SELECT to_regclass('public.audit_logs') AS audit_logs;
   ```

4. **Elegí una ventana de baja actividad.** `ALTER TABLE users ALTER COLUMN
   TYPE` y `CREATE INDEX` toman bloqueos; aunque el cambio sea rápido, no lo
   ejecutes en un pico.
5. **Limitá las esperas** para no dejar consultas colgadas si otra transacción
   bloquea la tabla:

   ```powershell
   $env:PGOPTIONS = '-c lock_timeout=5s -c statement_timeout=120s'
   ```

   Si el bloqueo expira, la migración falla y hace `ROLLBACK`; investigá quién
   retiene la tabla y reintentá en otro momento.

### 5.3 Aplicación

Con cliente local:

```powershell
$env:PGPASSWORD = 'la-clave'
psql -h localhost -p 5432 -U postgres -d libreria_pablito `
  -v ON_ERROR_STOP=1 `
  -f .\backend\database\migrations\001_indices_y_restricciones.sql

psql -h localhost -p 5432 -U postgres -d libreria_pablito `
  -v ON_ERROR_STOP=1 `
  -f .\backend\database\migrations\002_alinear_usuarios_y_auditoria.sql
```

Con Docker Compose:

```powershell
docker compose cp .\backend\database\migrations\002_alinear_usuarios_y_auditoria.sql db:/tmp/002.sql
docker compose exec -T db psql -U postgres -d libreria_pablito `
  -v ON_ERROR_STOP=1 -f /tmp/002.sql
```

`-v ON_ERROR_STOP=1` es obligatorio: sin él, `psql` puede seguir después de un
error y dejar un estado parcial. Los archivos abren una transacción; si una
sentencia falla, `psql` se detiene y la transacción queda abortada (PostgreSQL la
revierte al cerrar la conexión).

Verificación posterior:

```sql
-- Columnas y tabla
\d users
\d audit_logs

-- Restricciones (incluye las que 001 pudo dejar NOT VALID)
SELECT conname, contype, convalidated
FROM pg_constraint
WHERE conrelid IN ('users'::regclass, 'books'::regclass)
ORDER BY conname;

-- Índices relevantes
SELECT tablename, indexname
FROM pg_indexes
WHERE tablename IN ('users', 'books', 'audit_logs', 'session')
ORDER BY tablename, indexname;

-- La tabla de auditoría debe existir y estar vacía o con eventos nuevos
SELECT count(*) FROM audit_logs;
```

Si una restricción quedó `NOT VALID`, revisá el `NOTICE` de la migración,
corregí los datos y ejecutá `ALTER TABLE ... VALIDATE CONSTRAINT ...` cuando
corresponda. No la elimines sin entender por qué quedó así.

Después de migrar, el orden recomendado es: esquema primero, código nuevo después.
El código anterior tolera columnas más anchas y una tabla de auditoría nueva; el
código nuevo tolera que `audit_logs` falte (la auditoría es best effort), pero
necesita las columnas para aceptar nombres y correos largos.

### 5.4 Rollback

**Si la migración falla dentro de su transacción**, no hay nada que deshacer: la
transacción queda abortada y PostgreSQL la revierte. Verificá con `\d users`,
`\d audit_logs` y la consulta de restricciones de la sección anterior.

**Si la migración se aplicó y el problema aparece después**, preferí un arreglo
hacia adelante (una migración nueva) antes que deshacer a mano. Si necesitás
volver atrás 002, comprobá primero que no haya datos que no entren en el ancho
anterior:

```sql
SELECT max(char_length(name)) AS max_name,
       max(char_length(email)) AS max_email
FROM users;
-- Deben ser <= 100 y <= 150 para volver a VARCHAR(100)/VARCHAR(150).
```

Rollback lógico de 002 (solo si los datos lo permiten):

```sql
BEGIN;
DROP TABLE IF EXISTS audit_logs;
ALTER TABLE users ALTER COLUMN name TYPE VARCHAR(100);
ALTER TABLE users ALTER COLUMN email TYPE VARCHAR(150);
COMMIT;
```

Advertencias:

- `DROP TABLE audit_logs` elimina los eventos de auditoría; si son evidencia de un
  incidente, no los borres: restaurá el respaldo en otra base o dejá la tabla.
- Si hay valores más largos que el ancho anterior, el `ALTER` falla. En ese caso
  no fuerces el truncamiento: restaurá el respaldo o corregí los datos con una
  decisión de producto.
- 001 es más difícil de revertir a mano porque agrega restricciones, defaults e
  índices y normaliza datos. Para volver atrás 001, restaurá el respaldo completo
  en una base nueva y validá antes de cambiar la conexión.
- No hagas `DROP`/`ALTER` sobre producción sin una copia verificada y sin una
  ventana de mantenimiento.

Restauración de un respaldo en una base nueva:

```powershell
createdb -h localhost -U postgres libreria_restore
pg_restore -h localhost -U postgres -d libreria_restore .\backups\libreria_pablito.dump
# Validá la base restaurada antes de cambiar la aplicación.
```

Para cambiar la aplicación a la base restaurada, detené las escrituras, renombrá
las bases o cambiá `DATABASE_URL`, y reiniciá todas las instancias. Si el respaldo
es anterior a un incidente de seguridad, revocá todas las sesiones después de la
restauración: el respaldo puede contener sesiones válidas de antes del cambio.

### 5.5 Checklist de migración

Antes:

- [ ] Respaldo `pg_dump -Fc` creado y restaurado en una base descartable.
- [ ] Commit o versión de la aplicación que se va a desplegar registrado.
- [ ] Datos preexistentes revisados (correos duplicados, nulos, valores fuera de
      rango, longitudes).
- [ ] Ventana de baja actividad y responsable de la ventana definidos.
- [ ] `lock_timeout` y `statement_timeout` configurados.
- [ ] Plan de rollback y ubicación del respaldo comunicados.

Durante:

- [ ] Migraciones aplicadas en orden numérico, con `-v ON_ERROR_STOP=1`.
- [ ] `psql` terminó sin errores y sin `NOTICE` inesperados.
- [ ] Objetos verificados (`\d users`, `\d audit_logs`, restricciones e índices).
- [ ] Logs de la aplicación revisados durante la ventana.

Después:

- [ ] `/api/health` y `/api/ready` en `200`.
- [ ] Login, listado, estadísticas, exportación e importación probados.
- [ ] Evento de auditoría generado por un cambio de rol de prueba.
- [ ] Respaldos y retención revisados; la copia se conserva hasta cerrar el
      incidente o el despliegue.

### 5.6 Pruebas de humo posteriores

1. `GET /api/health` responde `200`.
2. `GET /api/ready` responde `200` con `database: "up"`.
3. Iniciá sesión con una cuenta de prueba y abrí `/api/books?limit=1`.
4. Pedí `/api/books/stats` y verificá `totalBooks`, `byStatus` y
   `averageRating`.
5. Exportá `GET /api/books/export?format=csv` y comprobá la cabecera.
6. Importá dos libros con `POST /api/books/import` y verificá
   `importedCount: 2`; repetí con una fila inválida y confirmá que no se inserta
   nada.
7. Como administrador, cambiá el rol de una cuenta de prueba y verificá el
   evento `USER_ROLE_CHANGED` en `audit_logs`.
8. Revisá los logs: no debe haber `fatal`, ni `Error en el almacén de sesiones`,
   ni `No se pudo registrar el evento de auditoría`.

## 6. Diagnóstico rápido por síntoma

| Síntoma | Causa probable | Acción |
| --- | --- | --- |
| `/api/ready` 503, `/api/health` 200 | PostgreSQL caído, credenciales, DNS o pool agotado. | Sección 3.4 y 2.4. |
| `500` con `timeout exceeded when trying to connect` | Pool saturado o consultas lentas. | Sección 2.4. |
| `429` en login | 5 intentos fallidos en 15 min por IP o límite global. | Sección 4.2. |
| Vuelve a login con «No pudimos iniciar sesión con Google…» | Cuenta local con contraseña usando Google, `state` vencido, credenciales ausentes o callback mal registrado. | Sección 4.5. |
| Todos los usuarios fueron deslogueados | `SESSION_SECRET` rotado, `session` vaciada, base cambiada o `MemoryStore` reiniciado. | Revisar configuración y `session`; volver a iniciar sesión. |
| Login responde `200` pero la siguiente petición es `401` | Cookie `Secure` sobre HTTP, `TRUST_PROXY` mal configurado o cookie descartada. | HTTPS o `NODE_ENV=development` local; revisar proxy. |
| `403` con «Token CSRF inválido o ausente» | Token vencido, cookie `lm.csrf` ausente o `SESSION_SECRET` cambiado. | Pedir `/api/csrf-token` de nuevo y reintentar. |
| `500` al subir una portada (`EACCES`/`Permission denied` en `/app/backend/data/covers`) | Volumen `datos_portadas` creado por una imagen anterior: quedó `root:root` y el contenedor corre como `node`. | Reparar el volumen existente: `docker compose run --rm --no-deps --user root app chown -R node:node /app/backend/data/covers`. No usar `down -v`: borra también la base y las portadas. |
| `401`/`403` en `/api/metrics` | Sin sesión admin, token ausente o token distinto. | Sección 3.3. |
| `relation "audit_logs" does not exist` en logs | Falta la migración 002. | Sección 5, aplicar 002. |
| `relation "users" does not exist` | Base incorrecta o esquema no aplicado. | Verificar `DB_NAME` y ejecutar `database.sql`/migraciones. |
| Disco lleno | Crecimiento de `session`, `audit_logs`, logs o respaldos. | Limpiar sesiones vencidas, revisar retención y `VACUUM`; sección 2.3. |
| Peticiones lentas sin errores | Pool, consultas sin índice, contención de locks. | Sección 2.4 y logs de consultas. |
| El proceso no arranca | Falta `SESSION_SECRET`, base no configurada en producción o puerto ocupado. | Leer el mensaje de `config/env.js` y `server.js`. |
| Apagado demorado más de 10 s | Peticiones en curso o pool que no cierra. | Revisar logs de `server.js`; el proceso fuerza salida con código 1. |

## 7. Reinicio y apagado ordenado

`backend/server.js` crea un servidor HTTP explícito y escucha `SIGINT` y
`SIGTERM`:

1. deja de aceptar conexiones y cierra las inactivas;
2. espera las peticiones en curso;
3. cierra el pool con `pool.end()`;
4. sale con código `0`. Si pasan 10 segundos, registra el problema y sale con
   código `1`.

En Docker, `docker stop` envía `SIGTERM` y el flujo funciona. En Windows, el
envío de señales entre procesos está limitado; usá el gestor de procesos o
detené el proceso de forma controlada.

```powershell
# Docker
docker compose stop app
docker compose up -d app

# Proceso local
# Ctrl+C envía SIGINT; verificá los logs de «Apagado completado».
```

Un reinicio:

- **no** borra las sesiones cuando el almacén es PostgreSQL; las personas siguen
  logueadas (con `MemoryStore`, en desarrollo, sí se pierden);
- **sí** limpia los contadores de rate limit en memoria;
- **no** aplica migraciones ni recarga un archivo `.env`; para eso hay que
  reiniciar el proceso con la configuración nueva;
- debe ir seguido de `GET /api/health` y `GET /api/ready`.

## 8. Checklist de incidente

1. Registrá hora, síntomas, alcance y último cambio desplegado.
2. Comprobá `/api/health`, `/api/ready` y, si tenés acceso, `/api/metrics`.
3. Revisá logs por `level`, `requestId` y errores de PostgreSQL o auditoría.
4. Si hay `429`, seguí la sección 4; si hay `503`, la sección 3.4; si hay
   `500` de pool, la sección 2.4.
5. Si sospechás compromiso de cuenta, revocá sesiones (sección 4.4) y revisá
   `audit_logs`.
6. Si el problema es de esquema, no improvises `ALTER` en producción: seguí la
   sección 5 con respaldo y ventana.
7. Documentá la causa, la acción y el seguimiento; si el incidente reveló una
   deuda, abrí un ADR o una tarea con el archivo y la línea afectados.
