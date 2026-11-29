# 0010. Observabilidad Prometheus y pruebas de contrato y extremo a extremo

- Estado: Aceptado
- Fecha: 2026-11-29
- Decisores: mantenedor del proyecto

## Contexto y problema

El backend solo expone `GET /api/health`, que responde `200 { "status": "ok" }`
sin consultar PostgreSQL. Es un liveness correcto y barato, pero no sirve como
readiness: si la base está caída, el proceso sigue diciendo que está sano y un
orquestador le sigue enviando tráfico. [OPERACION.md](../OPERACION.md) lo dice
explícitamente: para comprobar PostgreSQL, el orquestador debía usar una consulta
propia. Tampoco había métricas: la única visibilidad era el log
estructurado de `pino`, útil para seguir un `requestId`, pero insuficiente para
calcular tasa de errores, latencia o presión de memoria en Prometheus.

La documentación de la API es una fuente de verdad en `docs/openapi.yaml`, pero
nada impedía que una ruta nueva quedara sin documentar o que la spec describiera
una operación que ya no existe. La suite de pruebas tampoco tenía navegador: el
ADR [0006](0006-estrategia-de-pruebas.md) dejó las pruebas E2E como plan futuro y
`playwright-core` estaba instalado sin uso. Los flujos de interfaz, la
accesibilidad y la integración real entre frontend y API quedaban fuera de la
automatización.

La decisión debe mantener el arranque simple, no agregar un agente ni un servicio
externo y conservar la postura del proyecto: Node.js 22, Express, `node:test`,
sin frameworks de test adicionales.

## Decisión

### 1. Separar liveness, readiness y métricas

- **`GET /api/health` (liveness).** Se conserva tal como está en `backend/app.js`:
  no consulta la base, no pasa por autenticación y responde
  `200 { "status": "ok" }`. Su contrato es «el proceso atiende HTTP».
- **`GET /api/ready` (readiness).** Se incorpora en
  `backend/routes/opsRoutes.js`, montado bajo `/api` desde `backend/app.js`.
  Ejecuta `SELECT 1` con `getPool()` y responde:
  - `200 { "status": "ready", "database": "up" }` si PostgreSQL contesta;
  - `503 { "status": "not_ready", "database": "down" }` si falla.

  El detalle del error no se devuelve al cliente: se registra con `req.log` y el
  `requestId`, igual que el resto de la aplicación. Un fallo de base no debe
  reiniciar el proceso (eso es liveness), solo retirarlo del balanceo (readiness).
- **`GET /api/metrics` (métricas).** Vive en el mismo router, no consulta la base
  y responde texto Prometheus:
  - `Content-Type: text/plain; version=0.0.4; charset=utf-8`;
  - `Cache-Control: no-store`;
  - `401` sin credenciales, `403` con sesión que no es `admin`;
  - `200` con una sesión de administrador o con `METRICS_TOKEN` válido.

  El token se acepta en `Authorization: Bearer <token>` o en
  `x-metrics-token`. Se compara con `crypto.timingSafeEqual` y nunca se registra.
  Si `METRICS_TOKEN` no está configurado, la única vía es una sesión `admin`.
  Si hay token configurado y la petición no se autentica, se envía
  `WWW-Authenticate: Bearer realm="metrics"`.
- **`METRICS_TOKEN`.** Se agrega como variable opcional en
  `backend/config/env.js` (sin valor por defecto) y se congela en `config`; un
  cambio exige reiniciar el proceso. No se expone en `/api/health` ni en logs.

### 2. Métricas sin dependencias nuevas

`backend/lib/metrics.js` mantiene el registro en memoria y genera el texto
Prometheus en cada raspado:

| Métrica | Tipo | Etiquetas |
| --- | --- | --- |
| `process_uptime_seconds` | gauge | — |
| `process_resident_memory_bytes` | gauge | — |
| `http_requests_total` | counter | `method`, `route`, `status` |
| `http_request_duration_seconds` | histogram | `method`, `route`, `status` |

Detalles:

- El middleware se registra antes de las rutas y escucha el evento `finish` de la
  respuesta; así observa también `404` y errores.
- `route` usa el patrón que resolvió Express (`/api/books/:id`), no la URL
  concreta. Las peticiones que no llegaron a una ruta se agrupan bajo
  `unmatched`; la cardinalidad de series queda acotada por las rutas y los
  estados, no por los ids.
- El histograma usa cubos fijos de 5 ms a 10 s más `+Inf`, acumulados como exige
  el formato Prometheus.
- Los contadores son del proceso: no hay persistencia ni agregación entre
  instancias. Prometheus debe raspar cada réplica y no se deben sumar gauges de
  procesos distintos.
- No se agrega `prom-client`; el formato se genera a mano y se prueba en
  `backend/test/unit/opsRoutes.test.js`. Si más adelante se necesitan métricas de
  PostgreSQL, colas o instrumentación más rica, se evaluará una dependencia
  específica.

### 3. Prueba de contrato OpenAPI

`backend/test/unit/openapiContract.test.js` compara la implementación con
`docs/openapi.yaml` sin levantar el servidor:

1. Parsea la spec con `yaml` y recolecta las operaciones `método + ruta`.
2. Recorre `app._router.stack`, incluidos los routers montados con `app.use()`, y
   normaliza la ruta de Express (`:id` → `{id}`, sin barras finales).
3. Falla si una operación documentada no existe en Express.
4. Falla si una ruta de la API existe en Express y no está documentada.

Hay dos excepciones explícitas y acotadas:

- `GET /api/docs` lo sirve Swagger UI como middleware, no como `route` de
  Express; la prueba lo sabe y no lo trata como ruta faltante.
- `GET /api/ready` y `GET /api/metrics` se documentan en `docs/openapi.yaml`
  durante la consolidación. Mientras la spec no los incluya, la prueba mantiene
  una lista de excepciones nombrada; esa lista debe vaciarse cuando se documenten.

La prueba verifica **existencia de método y ruta**, no la forma de las respuestas
ni los códigos. Los contratos de datos siguen cubiertos por las pruebas de
integración y por la revisión de `docs/API.md`; una validación de esquemas de
respuesta sería un paso posterior.

### 4. Pruebas E2E y de accesibilidad con Playwright

Se agrega una capa E2E en `backend/test/e2e/`, ejecutada con `node:test` y
`playwright-core` (ya presente en `backend/package.json`), sin adoptar
`@playwright/test` ni un segundo runner:

- Un helper levanta la aplicación en un puerto efímero con una base PostgreSQL de
  pruebas (`TEST_DATABASE_URL`) y un `SESSION_SECRET` de pruebas; nunca usa la
  base de desarrollo ni credenciales de producción. Reutiliza la preparación de
  `backend/test/support/db.js` para aplicar el esquema y crear usuarios.
- El navegador se lanza **headless** en CI (Chromium). En local se puede abrir
  con headed para depurar mediante una variable de entorno.
- Flujos mínimos: registro y login, catálogo con paginación y búsqueda, edición
  del perfil, panel de administración con usuarios/roles, exportación e
  importación, y cierre de sesión con reingreso.
- Accesibilidad: se inyecta `axe-core` (nueva `devDependency`) en las páginas
  críticas y se ejecutan las reglas `wcag2a` y `wcag2aa`; la prueba falla ante
  violaciones `critical` o `serious`. Se complementa con comprobaciones de
  teclado y foco (enlace «Saltar al contenido», `<dialog>` de confirmación,
  etiquetas de formulario, un solo `h1` y estados `aria-live`) que axe no cubre.
  El resultado automático es una señal, no una certificación de accesibilidad.
- El script se expone como `npm run test:e2e`. El CI lo ejecuta en un job
  separado, instala el navegador headless y publica capturas o trazas solo si
  falla. Los tests E2E no se ejecutan como parte de `npm test` para no hacer más
  lento el ciclo unitario.

## Consecuencias

### Positivas

- Un orquestador puede distinguir «el proceso está vivo» de «puede recibir
  tráfico». Una caída de PostgreSQL retira la instancia del balanceo sin
  reiniciarla en bucle.
- `/api/health` sigue siendo barato y no depende de la base; `/api/ready` es la
  única sonda que consulta PostgreSQL.
- Las métricas permiten calcular tasa de errores, latencia p95/p99, `429` y
  memoria sin agregar un agente ni una dependencia de runtime.
- El endpoint de métricas está cerrado por defecto y no filtra información
  interna a cualquiera que alcance el puerto.
- La prueba de contrato convierte la documentación en un requisito verificable:
  una ruta nueva sin documentar rompe la suite.
- La suite E2E cubre la integración real entre páginas, API, sesión y base; los
  errores de DOM, navegación y accesibilidad dejan de depender solo de una
  revisión manual.
- Todo el stack sigue con `node:test`; no se incorpora Jest, Vitest ni Cypress.

### Negativas

- `/api/ready` agrega una consulta `SELECT 1` por sonda. Una sonda agresiva (cada
  segundo, o muchas réplicas) compite por el pool de 10 conexiones; conviene un
  período de 10 a 30 segundos y no usarla como liveness.
- Las métricas viven en memoria y se pierden al reiniciar. No hay agregación
  entre instancias, ni métricas de PostgreSQL, pool, sesiones o trabajos: para
  eso haría falta otro exportador o una decisión posterior.
- La cantidad de series está acotada por rutas, métodos y estados, pero sigue
  creciendo con cada combinación; no hay límite de memoria ni expiración de
  series antiguas.
- `METRICS_TOKEN` es estático y se lee al arrancar. Rotarlo exige reiniciar y
  actualizar el scrape; no hay rotación automática.
- El test de contrato es estructural: no detecta que una respuesta cambie de
  forma, que falte un código o que un `example` sea inválido. Da una garantía
  útil pero parcial.
- Las pruebas E2E son más lentas y frágiles que las unitarias; dependen de un
  navegador, de la base y de datos reproducibles. Un fallo de infraestructura
  puede parecer un fallo de producto.
- `axe-core` detecta una parte de los problemas de accesibilidad; no reemplaza
  una revisión manual con lector de pantalla ni pruebas con personas usuarias.
- El job de CI de E2E suma tiempo y necesita instalar el navegador; si se vuelve
  inestable, hay que estabilizar los datos y los selectores, no desactivarlo.

### Neutrales

- `/api/health` y `/api/ready` comparten el router operativo, pero tienen
  propósitos distintos y no deben intercambiarse en las sondas.
- `/api/metrics` se monta después del límite global de 300 peticiones cada
  15 minutos; un scrape cada 15–30 segundos está muy por debajo, pero varios
  raspadores o pruebas de carga pueden consumir el cupo.
- La autenticación de métricas por sesión `admin` reutiliza el middleware de
  sesión; no se agrega un usuario técnico.
- La suite E2E usa la configuración de pruebas y una base dedicada; no cambia el
  contrato de la aplicación.

## Alternativas consideradas

- **Hacer que `/api/health` consulte PostgreSQL.** Unifica sondas, pero convierte
  una caída de base en un fallo de liveness y el orquestador reinicia un proceso
  sano en bucle. Se descartó.
- **Usar `/api/health` como readiness.** Es lo que había: el tráfico sigue
  llegando a una instancia que no puede consultar la base. Se descartó.
- **Exponer `/api/metrics` sin autenticación en la red interna.** Menos
  configuración, pero publica rutas, volúmenes y estado del proceso a cualquiera
  que alcance el puerto. Se descartó; el token es opcional y barato.
- **Adoptar `prom-client`.** Es el estándar de facto y trae más tipos de métricas,
  pero agrega una dependencia de runtime para un conjunto pequeño y ya probado.
  Se puede reconsiderar si se instrumentan pool, colas y base.
- **Usar `@playwright/test`.** Mejor runner, reportes y *fixtures*, pero suma un
  segundo framework de test y configuración paralela. El proyecto ya usa
  `node:test` y `playwright-core`; se prefiere mantener una sola pila.
- **Cypress o Selenium.** Cubren lo mismo con otra instalación y otro modelo de
  ejecución; no hay una razón para cambiar.
- **Solo pruebas manuales de accesibilidad.** No son repetibles ni bloquean un
  merge; axe más comprobaciones de teclado da una red de seguridad mínima.
- **Validación completa de schemas OpenAPI (Dredd, Schemathesis).** Más potente,
  pero requiere servidor, datos y configuración adicional; el test estructural es
  el primer paso y puede crecer después.
- **Benchmark de carga como prueba de CI.** `tools/benchmark.mjs` sirve para
  comparar a mano, pero un umbral de rendimiento en CI sería frágil sin un
  entorno estable; se mantiene como herramienta operativa.

## Referencias

- `backend/routes/opsRoutes.js`: `/api/ready`, `/api/metrics` y autorización.
- `backend/lib/metrics.js`: contadores, histograma y texto Prometheus.
- `backend/config/env.js`: `METRICS_TOKEN`.
- `backend/app.js`: montaje de `/api/health`, middleware de métricas y router
  operativo.
- `backend/test/unit/opsRoutes.test.js`: readiness, autorización y formato.
- `backend/test/unit/openapiContract.test.js`: contrato con la spec.
- `backend/test/e2e/`: suite E2E y `axe-core`.
- `backend/test/support/db.js`: base PostgreSQL de pruebas.
- `backend/package.json`: `playwright-core`, `axe-core` y `test:e2e`.
- `docs/openapi.yaml`: especificación canónica.
- `docs/RENDIMIENTO.md`: detalle operativo de sondas, métricas y benchmark.
- `docs/OPERACION.md`, secciones 6, 8 y 10; `docs/PRUEBAS.md`.
- ADR [0006](0006-estrategia-de-pruebas.md).
