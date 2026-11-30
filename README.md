# Librería Magna · biblioteca personal

![Node.js 22](https://img.shields.io/badge/Node.js-22-3c873a?logo=nodedotjs&logoColor=white)
![Express 4](https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=white)
![PostgreSQL 16](https://img.shields.io/badge/PostgreSQL-16-4169e1?logo=postgresql&logoColor=white)
![Docker Compose](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)
[![CI](https://github.com/Sokir1/libreria-magna/actions/workflows/ci.yml/badge.svg)](https://github.com/Sokir1/libreria-magna/actions/workflows/ci.yml)
[![CodeQL](https://github.com/Sokir1/libreria-magna/actions/workflows/codeql.yml/badge.svg)](https://github.com/Sokir1/libreria-magna/actions/workflows/codeql.yml)
![Licencia MIT](https://img.shields.io/badge/licencia-MIT-3c873a)

Aplicación web para llevar una biblioteca personal: catálogo con portadas, estados de lectura, valoraciones y notas, panel de administración y acceso con Google. Backend **Express + PostgreSQL** con arquitectura en capas, y un frontend **sin frameworks ni build** (HTML, CSS y JavaScript) con tema claro/oscuro.

> English entry point: [README.en.md](README.en.md).

| Catálogo | Ficha del libro |
| --- | --- |
| ![Catálogo](docs/screenshots/catalogo-claro.png) | ![Detalle](docs/screenshots/detalle-claro.png) |

| Panel de administración | Tema oscuro |
| --- | --- |
| ![Panel](docs/screenshots/admin-claro.png) | ![Oscuro](docs/screenshots/catalogo-oscuro.png) |

## Qué resuelve

- **Catálogo personal** con título, autor, género, portada, notas y valoración de 0 a 5.
- **Seguimiento de lectura** en cuatro estados: por leer, leyendo, leído y abandonado.
- **Búsqueda y filtros** con paginación del lado del servidor.
- **Panel de administración** con catálogo paginado en el servidor, estadísticas de
  lectura, exportación CSV/JSON segura e importación masiva transaccional.
- **Dashboard de lectura** con totales por estado, promedio de valoración, géneros
  más leídos y últimos libros terminados.
- **Cuenta propia** con perfil, cambio de contraseña y aviso de sesión expirada.
- **Acceso con Google** opcional, sin romper el acceso por correo y contraseña.
- **Datos de demostración** listos para probar: 3 usuarios y 30 libros.

## Arranque rápido con Docker

```powershell
Copy-Item .env.example .env      # completá SESSION_SECRET, POSTGRES_PASSWORD y SEED_*
docker compose up -d --build --wait
docker compose exec app node database/seed.js
```

Abrí **http://localhost:3000** y entrá con las cuentas de demostración de tu `.env`
(`SEED_ADMIN_EMAIL` / `SEED_DEMO_PASSWORD`). Guía completa: [docs/DOCKER.md](docs/DOCKER.md).

## Arranque manual

Requisitos: **Node.js 22**, npm y PostgreSQL 16. El nombre interno de la base
`libreria_pablito` se conserva por compatibilidad.

```powershell
cd backend
npm ci
Copy-Item .env.example .env      # SESSION_SECRET de 32+ caracteres, conexión a PostgreSQL y credenciales SEED_*
createdb -U postgres libreria_pablito
psql -U postgres -d libreria_pablito -f database/database.sql
npm run seed
npm start
```

## API

Documentación navegable en **http://localhost:3000/api/docs** (Swagger UI) y
referencia en Markdown en [docs/API.md](docs/API.md). Hay 38 operaciones
documentadas en [docs/openapi.yaml](docs/openapi.yaml).

![Swagger UI de la API](docs/screenshots/api-swagger.png)

La captura se genera con `node tools/captura-api.mjs` contra una instancia local
levantada con Docker Compose y datos de demostración. El script usa Edge
(`channel: 'msedge'`), viewport 1440×900 y escala 2×, y espera a que Swagger UI
termine de renderizar.

```powershell
curl http://localhost:3000/api/health
curl -c cookies.txt http://localhost:3000/api/csrf-token
curl -b cookies.txt -H "x-csrf-token: <token>" -H "Content-Type: application/json" `
     -d '{"email":"demo_lectora@example.com","password":"..."}' `
     http://localhost:3000/api/auth/login
curl -b cookies.txt "http://localhost:3000/api/books?page=1&limit=5"
```

Las peticiones mutantes requieren el token CSRF en la cabecera `x-csrf-token`
(el frontend lo hace automáticamente en `frontend/js/api.js`).

## Pruebas y calidad

```powershell
cd backend
npm test                  # 382 casos: 320 se ejecutan sin base; 62 de integración se omiten sin TEST_DATABASE_URL
npm run test:e2e          # 4 pruebas E2E de navegador con Edge headless (ver docs/E2E.md)
npm run test:coverage     # c8 con umbrales (líneas ≥ 90 %, funciones ≥ 90 %, ramas ≥ 84 %); pasa sin base
npm run lint              # ESLint 9 (flat config)
npm run format:check      # Prettier
```

Medido el 2026-11-30 en `mejoras-2026-11-30` (`fb7789d`): 382 casos (320 sin
base y 62 de integración; con PostgreSQL 16 la suite de integración local da
62/62), cobertura de líneas 95,91 % (5.077/5.293), ramas 88,36 % (782/885) y
funciones 96,41 % (188/195), con 0 errores de ESLint. La integración en CI corre
contra PostgreSQL 16.

Los enlaces relativos del README y de `docs/` se validan desde la raíz:

```powershell
node tools/verificar-enlaces.mjs
```

Para correr la integración contra un PostgreSQL real:

```powershell
docker run -d --name lib-it -e POSTGRES_PASSWORD=test -e POSTGRES_DB=libreria_it -p 55433:5432 postgres:16-alpine
$env:TEST_DATABASE_URL='postgres://postgres:test@127.0.0.1:55433/libreria_it'
npm run test:integration
```

El CI corre lint, matriz de Node 22/24 con cobertura, integración con PostgreSQL
y la construcción de la imagen Docker. CodeQL analiza el código en cada push, en
cada pull request y semanalmente.

## Seguridad

- Cabeceras con **helmet** y CSP estricta (`'self'`, sin CDN), sin `X-Powered-By`.
- **CSRF** double-submit (`lm.csrf` + `x-csrf-token`) y **límites de intentos** por ruta.
- Contraseñas con **bcrypt** y validación de entrada con **zod** en cada endpoint.
- Sesión en **PostgreSQL** (`connect-pg-simple`), cookie `httpOnly`, `sameSite=lax` y
  **regeneración del id** en login, registro y callback de Google.
- **Rol y existencia revalidados** en PostgreSQL en cada petición protegida: una baja o
  degradación de rol rige de inmediato.
- **Auditoría** en `audit_logs` de login, registro, cambios de rol y bajas de usuarios.
- Autorización por propietario en libros (un libro ajeno responde 404) y rutas de admin protegidas.
- Logs estructurados con `pino` y un `requestId` por petición.

Política de reporte: [SECURITY.md](SECURITY.md). Endurecimiento, variables y
operación: [docs/OPERACION.md](docs/OPERACION.md); procedimientos de guardia y
respuesta a incidentes: [docs/RUNBOOK-OPERACION.md](docs/RUNBOOK-OPERACION.md).
Las decisiones están en [ADR 0007](docs/adr/0007-regeneracion-sesion-y-revalidacion-rol.md)
(sesión y rol) y [ADR 0008](docs/adr/0008-csp-estricta-y-auditoria-eventos.md)
(CSP y auditoría).

## Observabilidad

- `GET /api/health` es el **liveness** barato (no toca la base). `GET /api/ready`
  ejecuta `SELECT 1` y responde `200` o `503` para orquestadores.
- `GET /api/metrics` expone contadores e histogramas en formato Prometheus
  (`200 text/plain`), protegido por sesión `admin` o por `METRICS_TOKEN`
  (`401` sin credenciales, `403` sin rol suficiente).
- `npm run test:coverage` aplica umbrales de cobertura con `c8 --check-coverage`;
  `node tools/benchmark.mjs` mide latencias locales sin dependencias.
- Detalle operativo y de rendimiento: [docs/RENDIMIENTO.md](docs/RENDIMIENTO.md) y
  [ADR 0010](docs/adr/0010-observabilidad-prometheus-y-pruebas-e2e.md).

## Arquitectura

```mermaid
flowchart LR
    UI["HTML + CSS + JS<br/>frontend/"] --> EX["Express<br/>app.js"]
    EX --> RT["routes/"]
    RT --> CT["controllers/"]
    CT --> SV["services/"]
    SV --> PG[(PostgreSQL)]
    EX --> MW["middleware/<br/>sesión · CSRF · límites · validación"]
```

Regla de dependencia: `routes → controllers → services → db`. Los controladores
no escriben SQL y los servicios no conocen `req`/`res`.

Más detalle: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), diagramas de secuencia,
ERD y las decisiones en [docs/adr/](docs/adr). La paginación administrativa y la
exportación/importación transaccional se explican en
[ADR 0009](docs/adr/0009-paginacion-admin-export-import-transaccional.md). El caso
de estudio en inglés está en [docs/CASE-STUDY.md](docs/CASE-STUDY.md).

## Estructura

| Ruta | Responsabilidad |
| --- | --- |
| `backend/routes` | Endpoints y autorización |
| `backend/controllers` | Peticiones, respuestas y códigos de estado |
| `backend/services` | Reglas de negocio y SQL |
| `backend/schemas` | Validación con zod |
| `backend/middleware` | Sesión, CSRF, límites, validación, errores |
| `backend/database` | Esquema, migraciones y datos demo |
| `frontend/` | 9 páginas, sistema de diseño y cliente API |
| `docs/` | Arquitectura, ADRs, API, Docker, pruebas y operación |

## Datos de demostración

`npm run seed` crea el administrador configurado en `.env`, dos lectores
(`demo_lectora@example.com`, `demo_lector@example.com`) y 30 libros repartidos.
Es idempotente, nunca modifica cuentas existentes y acepta `--reset-demo` para
volver a sembrar solo lo demo. Detalle: [docs/DATOS-DEMO.md](docs/DATOS-DEMO.md).

## Alcance y deuda técnica

- Las portadas se suben como archivo local (PNG, JPEG o WebP, máximo 2 MB) y se
  guardan fuera de `frontend/`, en el directorio de datos del backend. La API las
  sirve en `/api/books/:id/cover` solo al dueño del libro o a un administrador;
  `cover_url` se conserva para portadas heredadas.
- El frontend sirve fuentes, estilos, scripts e imágenes desde `frontend/assets`;
  no usa CDNs y la CSP no declara orígenes externos. Las portadas externas
  heredadas muestran el marcador local; la vista previa de la subida usa `data:`.
- Los eventos de auditoría se guardan sin transacción junto a la operación de
  negocio: son *best effort* y nunca bloquean la respuesta.
- Las métricas de `/api/metrics` y los límites de peticiones viven en memoria del
  proceso: con varias réplicas, Prometheus debe raspar cada una y los contadores
  no se comparten.
- No hay cola de trabajos ni envío de correos: la recuperación de contraseña no
  está implementada.
- Las imágenes de arte clásico conservan su procedencia; revisá su licencia
  antes de un uso comercial.

## Licencia

Distribuido bajo licencia [MIT](LICENSE). Las imágenes de arte clásico son de
dominio público y conservan su procedencia; los recursos de terceros mantienen
sus propias licencias.

Autor: [Sokir1](https://github.com/Sokir1).
