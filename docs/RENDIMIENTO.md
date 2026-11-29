# Rendimiento, readiness y métricas

Guía operativa de los endpoints de salud, el registro Prometheus y el
micro-benchmark HTTP. Complementa [OPERACION.md](OPERACION.md) y
[PRUEBAS.md](PRUEBAS.md).

## 1. Liveness, readiness y métricas

| Endpoint | Qué comprueba | Costo | Respuestas |
| --- | --- | --- | --- |
| `GET /api/health` | Que el proceso Express atiende HTTP. No consulta PostgreSQL. | Muy bajo | `200 { "status": "ok" }`. |
| `GET /api/ready` | Que PostgreSQL responde ejecutando `SELECT 1`. | Una ida y vuelta a la base por petición. | `200 { "status": "ready", "database": "up" }` o `503 { "status": "not_ready", "database": "down" }`. |
| `GET /api/metrics` | Estado interno del proceso y contadores HTTP. | Muy bajo; no consulta la base. | `200` con texto Prometheus, `401` sin credenciales o `403` con sesión no administradora. |

`/api/health` es el **liveness** que debe usar Docker/Kubernetes. `/api/ready` es
el **readiness**: si PostgreSQL no responde, el orquestador deja de enviar tráfico
a esa instancia sin reiniciar el proceso. Ambos están implementados en
[`backend/routes/opsRoutes.js`](../backend/routes/opsRoutes.js).

```powershell
curl.exe -i http://localhost:3000/api/health
curl.exe -i http://localhost:3000/api/ready
```

El readiness devuelve `503` sin filtrar el error interno de PostgreSQL; el detalle
queda en el log estructurado con el `requestId` de la petición.

## 2. Autenticación de `/api/metrics`

El endpoint está cerrado por defecto. Se habilita de una de estas dos formas:

1. **Sesión de administrador.** La cookie `lm.sid` debe pertenecer a una cuenta con
   rol `admin`. Es la vía natural desde el navegador o desde un panel interno.
2. **Token de scraping.** Si `METRICS_TOKEN` está definido en el entorno, se acepta
   el valor en cualquiera de estas cabeceras:
   - `Authorization: Bearer <token>`
   - `x-metrics-token: <token>`

Si `METRICS_TOKEN` no está configurado, solo la sesión de administrador puede
leer las métricas. El token se compara en tiempo constante y nunca se registra en
los logs.

```powershell
# Definir el token en el entorno del servidor antes de arrancarlo.
$env:METRICS_TOKEN = 'un-token-largo-y-aleatorio'

# Consultarlo desde la misma máquina.
curl.exe -H "Authorization: Bearer $env:METRICS_TOKEN" http://localhost:3000/api/metrics
```

Para un scrape de Prometheus se puede usar `authorization` o `authorization_file`
en la configuración del job, sin exponer el token en la URL.

## 3. Formato de las métricas

La respuesta usa `Content-Type: text/plain; version=0.0.4; charset=utf-8` y
`Cache-Control: no-store`. No se agrega ninguna dependencia: el registro vive en
[`backend/lib/metrics.js`](../backend/lib/metrics.js).

| Métrica | Tipo | Etiquetas | Descripción |
| --- | --- | --- | --- |
| `process_uptime_seconds` | gauge | — | Segundos desde el arranque del proceso. |
| `process_resident_memory_bytes` | gauge | — | Memoria residente (RSS) en bytes. |
| `http_requests_total` | counter | `method`, `route`, `status` | Peticiones HTTP atendidas. |
| `http_request_duration_seconds` | histogram | `method`, `route`, `status` | Duración en segundos, con cubos de 5 ms a 10 s y `+Inf`. |

La etiqueta `route` usa el patrón declarado en Express (`/api/books/:id`), no la
URL concreta, para que la cantidad de series quede acotada. Las peticiones que no
coinciden con ninguna ruta se agrupan como `unmatched`.

Ejemplo (recortado):

```text
# HELP process_uptime_seconds Tiempo desde el arranque del proceso.
# TYPE process_uptime_seconds gauge
process_uptime_seconds 123.456
# HELP process_resident_memory_bytes Memoria residente (RSS) del proceso.
# TYPE process_resident_memory_bytes gauge
process_resident_memory_bytes 73400320
# HELP http_requests_total Peticiones HTTP por método, ruta y estado.
# TYPE http_requests_total counter
http_requests_total{method="GET",route="/api/health",status="200"} 42
# HELP http_request_duration_seconds Duración de las peticiones HTTP.
# TYPE http_request_duration_seconds histogram
http_request_duration_seconds_bucket{method="GET",route="/api/health",status="200",le="0.005"} 30
http_request_duration_seconds_bucket{method="GET",route="/api/health",status="200",le="+Inf"} 42
http_request_duration_seconds_sum{method="GET",route="/api/health",status="200"} 0.087
http_request_duration_seconds_count{method="GET",route="/api/health",status="200"} 42
```

Las series se mantienen en memoria mientras vive el proceso. No hay persistencia
ni agregación entre instancias: en un despliegue con varias réplicas, Prometheus
debe raspar cada una (o usar un agregador) y no se deben sumar los gauges.

## 4. Micro-benchmark

[`tools/benchmark.mjs`](../tools/benchmark.mjs) usa solo `fetch`, `performance` y
`node:util`. Mide latencias y rendimiento de un endpoint sin instalar nada:

```powershell
# Calentamiento + 300 peticiones con 20 en paralelo contra el liveness.
node tools/benchmark.mjs

# Ruta y volumen explícitos.
node tools/benchmark.mjs --url http://localhost:3000 --path /api/ready --requests 100 --concurrency 5

# Métricas con token.
$env:METRICS_TOKEN = 'un-token-largo-y-aleatorio'
node tools/benchmark.mjs --path /api/metrics --token $env:METRICS_TOKEN --requests 200 --concurrency 5
```

Opciones principales:

| Opción | Valor por defecto | Uso |
| --- | --- | --- |
| `--url` | `http://127.0.0.1:3000` | Origen del servidor. |
| `--path` | `/api/health` | Ruta a medir; puede incluir query string. |
| `--method` | `GET` | Verbo HTTP. |
| `--requests` | `300` | Peticiones medidas (sin contar el calentamiento). |
| `--concurrency` | `20` | Peticiones simultáneas. |
| `--warmup` | `20` | Peticiones descartadas antes de medir. |
| `--timeout` | `5000` | Límite por petición en milisegundos. |
| `--token` | — | Envía `Authorization: Bearer <token>`. |
| `--cookie` | — | Envía una cookie de sesión (`lm.sid=...`). |
| `--header` | — | Cabecera adicional con formato `Nombre: valor`; se puede repetir. |
| `--json` | `false` | Salida JSON para guardar o comparar resultados. |

Para medir un endpoint autenticado con sesión:

```powershell
node tools/benchmark.mjs --path /api/books --cookie "lm.sid=<valor-de-la-cookie>" --requests 100
```

El script imprime mínimo, p50, p90, p95, p99, máximo y promedio de latencia, más
la duración, las peticiones por segundo, la distribución de estados y los bytes
recibidos. Sale con código `1` si alguna respuesta no es `2xx` o hay errores de
red, de modo que se puede usar en una comprobación manual o en un pipeline. No
reemplaza a una herramienta de carga completa (k6, autocannon, Artillery): sirve
para detectar regresiones gruesas y para comparar antes/después de un cambio.

Interpretación rápida:

- Una suba de `p95` con `p50` estable suele indicar contención puntual (pool de
  PostgreSQL, GC o límite de peticiones).
- Un `429` en la distribución de estados indica que el limitador global actuó:
  espaciá las peticiones o revisá si el escenario es realista.
- Para readiness, no conviene usar una concurrencia alta: cada petición ejecuta
  `SELECT 1` y compite por el pool de 10 conexiones. Una sonda cada 10–30 s con
  `--requests 10` alcanza para comprobar disponibilidad.

## 5. Contrato OpenAPI y cobertura

El contrato entre la implementación y [`docs/openapi.yaml`](openapi.yaml) se
verifica con:

```powershell
cd backend
node --test test/unit/openapiContract.test.js
```

La prueba recorre el router de Express y compara método + ruta con las operaciones
documentadas. Falla si una operación documentada no existe o si aparece una ruta
de la API sin documentar. Hay dos excepciones explícitas:

- `GET /api/docs` lo sirve Swagger UI como middleware, no como `route` de Express.
- `GET /api/ready` y `GET /api/metrics` son endpoints operativos nuevos que se
  documentarán en `openapi.yaml` durante la fusión de la ola 2.

La cobertura se exige con `c8 --check-coverage`:

```powershell
cd backend
npm run test:coverage
```

Los umbrales configurados en `package.json` son **83 % de líneas y sentencias,
86,05 % de ramas y 68 % de funciones**, por encima del baseline medido antes de
este cambio (81,85 % / 86,03 % / 63,63 %). Si una mejora legítima baja la
cobertura, hay que agregar pruebas; no se debe reducir el umbral sin una decisión
explícita.

## 6. Apagado ordenado

El apagado no requiere una herramienta adicional y ya está cubierto por
`SIGTERM`/`SIGINT` en [`backend/server.js`](../backend/server.js): deja de aceptar
conexiones, espera las peticiones en curso, cierra el pool de PostgreSQL y sale
con código `0`. Si las tareas no terminan en 10 segundos, registra el problema y
sale con código `1`. En Docker, `docker stop` envía `SIGTERM`; en Windows el envío
de señales entre procesos está limitado por el sistema operativo (ver
[OPERACION.md](OPERACION.md#9-apagado-limpio)).
