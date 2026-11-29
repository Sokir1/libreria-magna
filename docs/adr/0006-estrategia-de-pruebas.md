# 0006. Estrategia de pruebas: HTTP con `node:test` y plan de integración

> **Nota de vigencia (2026-11-28):** este ADR registra el estado inicial de la
> suite. El plan se completó: hoy hay pruebas unitarias con pool falso, pruebas
> HTTP y 45 pruebas de integración con PostgreSQL real, con lint y cobertura con
> umbrales en CI. El detalle está en [PRUEBAS.md](../PRUEBAS.md).

- Estado: Aceptado con deuda
- Fecha: 2026-11-28
- Decisores: mantenedor del proyecto

## Contexto y problema

El backend tiene 18 endpoints, dos estrategias de autenticación y consultas SQL que no se pueden ejecutar sin PostgreSQL. La suite actual (`backend/test/http.test.js`) usa el runner nativo `node:test` y `fetch` para probar la aplicación HTTP real montada en un puerto efímero. Son cinco pruebas:

1. `GET /api/health` responde `200` sin base de datos.
2. `/`, `/css/styles.css` y `/js/main.js` se sirven desde el mismo origen.
3. `/api/auth/me` responde `401` sin sesión.
4. Un registro incompleto responde `400` sin consultar la base.
5. Una petición con `Origin` arbitrario no recibe `Access-Control-Allow-Origin`.

La suite no levanta PostgreSQL, no prueba login, CRUD, permisos ni errores de restricciones. El `package.json` incluye `supertest`, `pg-mem`, `playwright-core` y `c8`, pero solo se usa `c8` en el script `test:coverage`. El workflow `.github/workflows/ci.yml` ejecuta `npm ci` y `npm test` en Node 22; no ejecuta lint porque no hay configuración de ESLint.

La pregunta es qué estrategia conviene: mantener pruebas HTTP sin infraestructura, sumar pruebas unitarias de servicios con la base simulada, o montar una base PostgreSQL real en CI. Cada opción cambia el tiempo de ejecución y la confianza que ofrece.

## Decisión

Se mantiene como base una **suite HTTP de caja negra con `node:test` y `fetch`**, sin dependencias de base de datos, y se planifica una segunda capa de integración:

- Las pruebas existentes se conservan como *smoke tests* del arranque, middlewares, archivos estáticos y validaciones que no consultan la base.
- El runner es el nativo de Node (`node --test`), sin Jest ni Vitest. No se agrega un framework de mocking.
- La cobertura se mide con `c8` mediante `npm run test:coverage`; se interpreta como señal, no como objetivo.
- La integración con PostgreSQL se hará en una fase posterior con una de estas dos variantes, decidida al implementarla:
  - **PostgreSQL real efímero**, local o como servicio en CI, con un esquema aplicado desde `database/database.sql` y limpieza entre pruebas.
  - **`pg-mem`** para pruebas rápidas de servicios y controladores, aceptando que no reproduce todas las restricciones ni el comportamiento exacto del motor.
- Las pruebas de integración cubrirán, como mínimo: registro con email duplicado, login correcto e incorrecto, cookie de sesión, `GET /api/auth/me`, CRUD de libros, `403` por propiedad, `?all=true` solo para admin, cambio de rol y borrado en cascada.
- Las pruebas de UI con `playwright-core` quedan fuera del alcance inmediato; primero debe existir una base estable y datos de prueba reproducibles.
- El CI seguirá ejecutando la suite sin servicios externos; cuando exista integración, se agregará el servicio de PostgreSQL y el paso de lint (con su configuración).

No se escriben pruebas contra `MemoryStore` como si fuera producción: las pruebas HTTP pueden iniciar sesión porque el store vive en el mismo proceso, pero eso no valida persistencia ni escalado.

## Consecuencias

### Positivas

- La suite actual es rápida (unos segundos), no requiere PostgreSQL y se ejecuta en cualquier máquina con Node 22.
- Usa la aplicación real, no mocks de Express: cubre el orden de middlewares, el manejo de errores y el enrutamiento de estáticos.
- El runner nativo evita dependencias de test y mantiene el proyecto alineado con Node 22.
- `c8` ya está configurado para reporte de texto, `lcov` y resumen.
- La estrategia de integración está acotada a flujos concretos y puede implementarse sin reescribir la suite actual.

### Negativas

- La cobertura real es baja: no se prueba SQL, ni sesiones persistidas, ni permisos sobre recursos, ni errores de restricciones.
- Un cambio en una consulta o en el esquema puede romper la aplicación sin que la suite falle.
- `supertest`, `pg-mem` y `playwright-core` están instalados pero sin uso, lo que sugiere una estrategia más completa de la que existe.
- Las pruebas HTTP comparten el pool y llaman a `pool.end()` en `after`; si se agregan más archivos de prueba que importen `app`, hay que coordinar el cierre para no dejar handles abiertos.
- No hay fábricas de datos ni base de prueba; agregar integración requerirá decidir cómo sembrar y limpiar.
- El CI no ejecuta lint, así que los errores de estilo no bloquean un merge.

### Neutrales

- `node --test` descubre archivos de prueba por convención; hoy solo hay uno.
- Las pruebas no cargan `dotenv`; establecen `SESSION_SECRET` directamente antes de importar `app`. Ese patrón debe repetirse en archivos nuevos.

## Plan de implementación

1. Extraer un helper de prueba que cree la aplicación, escuche en puerto `0` y cierre servidor y pool de forma ordenada.
2. Añadir pruebas de integración de autenticación con PostgreSQL real o `pg-mem`, según disponibilidad en CI.
3. Añadir pruebas de CRUD y de autorización (propietario, otro usuario, administrador).
4. Incorporar `npm run lint` al workflow cuando exista `eslint.config.js`.
5. Evaluar pruebas E2E mínimas con `playwright-core` sobre los flujos de login y alta de libro.

## Alternativas consideradas

- **Jest o Vitest**: ecosistema amplio y mocks integrados, pero agregan dependencias y configuración para un proyecto que ya tiene un runner nativo suficiente.
- **Supertest para todas las peticiones**: simplifica la sintaxis, pero no aporta sobre `fetch` y añade una capa que oculta el servidor real.
- **Solo `pg-mem`**: rápido y sin servicios, pero puede divergir del PostgreSQL real en restricciones, tipos y funciones; sirve como complemento, no como única validación.
- **Solo PostgreSQL real**: máxima fidelidad, pero exige servicio, credenciales y limpieza; es la opción recomendada para los flujos críticos.
- **Playwright E2E como base**: valida la interfaz completa, pero es lento, frágil sin datos estables y no aísla la causa de un fallo.

## Referencias

- `backend/test/http.test.js`
- `backend/package.json`: scripts `test` y `test:coverage`.
- `.github/workflows/ci.yml`
- ADR [0004](0004-arquitectura-en-capas.md).
- `docs/ARCHITECTURE.md`, sección 8.
