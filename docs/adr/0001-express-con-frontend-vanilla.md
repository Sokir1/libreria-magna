# 0001. Express con frontend estático sin SPA

> **Nota de vigencia (2026-11-28):** la decisión de mantener HTML, CSS y
> JavaScript sin SPA ni bundler sigue vigente. El detalle de aquel momento cambió:
> el frontend ya no usa Bootstrap ni CDNs, sino un sistema de diseño propio con
> fuentes y recursos locales. El estado actual está en
> [ARCHITECTURE.md](../ARCHITECTURE.md#7-frontend).

- Estado: Aceptado
- Fecha: 2026-11-28
- Decisores: mantenedor del proyecto

## Contexto y problema

Librería Magna es una aplicación de un solo despliegue y un solo origen. El backend Express sirve tanto la API JSON como las nueve páginas de `frontend/pages` (`index`, `login`, `register`, `dashboard`, `items`, `create-item`, `edit-item`, `profile` y `admin`). Los requisitos de interfaz son formularios, tablas, tarjetas y dos gráficos; no hay colaboración en tiempo real, ni aplicación móvil, ni requisitos de SEO avanzados.

El proyecto nació como trabajo académico y hoy se usa como pieza de portafolio. La prioridad es que una persona pueda clonar el repositorio, ejecutar `npm ci` y `npm start`, y entender el flujo completo leyendo pocos archivos. Cada dependencia adicional de frontend implica un `package.json` distinto, un bundler, un servidor de desarrollo y un proceso de build que debe documentarse y mantenerse.

La alternativa convencional sería una SPA con React o Vue y Vite. Eso resolvería la composición de componentes, pero agregaría un segundo ecosistema de dependencias para una interfaz que hoy se resuelve con HTML semántico, Bootstrap por CDN y funciones de JavaScript que llaman a `fetch('/api/...')`.

## Decisión

Se mantiene **Express como único servidor** y un **frontend estático sin framework ni build**:

- `express.static` monta `/css`, `/js` y `/assets` desde `frontend/`.
- `GET /` entrega `frontend/pages/index.html`; `GET /:page.html` valida el nombre con `^[a-z\-]+$` y entrega la página correspondiente.
- Cada página incluye Bootstrap 5.3.3 por CDN, su CSS local y los scripts que necesita, en orden: `main.js` y luego el script de la página.
- La comunicación con el backend es `fetch` con `credentials: 'include'` a rutas relativas `/api/...`; no hay CORS porque todo comparte origen.
- La lógica compartida vive en `frontend/js/main.js`: `apiFetch`, `requireSession`, `escapeHTML`, navbar, alertas y tema oscuro.

No se incorporará un framework de frontend sin un ADR que reemplace esta decisión y describa la migración.

## Consecuencias

### Positivas

- Un solo `npm ci`, un solo proceso y un solo puerto para desarrollo y demostración.
- Sin paso de compilación: lo que está en `frontend/` es lo que ejecuta el navegador, lo que simplifica la revisión del código.
- La cookie de sesión funciona sin configuración CORS ni tokens en `localStorage`.
- Las páginas se pueden abrir directamente y el backend puede servirlas en pruebas HTTP sin herramientas de navegador.
- El costo de infraestructura es mínimo: Node.js, PostgreSQL y un proceso.

### Negativas

- La composición se hace por página; no hay componentes reutilizables más allá de funciones globales.
- `frontend/js/main.js` expone funciones en el ámbito global y depende del orden de los `<script>`; un error de carga rompe la página.
- Cada navegación recarga el documento y vuelve a pedir recursos.
- No hay tipado, bundling, tree shaking ni verificación de imports.
- Bootstrap, Chart.js y jsPDF se cargan desde CDN: sin red, la interfaz pierde estilos y gráficos.
- Probar la interfaz requiere un navegador; hoy no hay pruebas de UI.

### Neutrales

- El frontend puede migrarse a módulos ES o a un framework más adelante sin tocar la API, porque el contrato es HTTP/JSON.

## Alternativas consideradas

- **React + Vite (SPA)**: buena composición y ecosistema, pero duplica la toolchain, exige decidir enrutamiento y estado, y no aporta valor proporcional para nueve páginas de formularios.
- **Next.js con SSR**: resuelve SEO y rutas, pero introduce un framework de servidor que reemplazaría a Express y complicaría el despliegue académico.
- **Plantillas del servidor (EJS o Pug)**: evitarían el fetch inicial en dashboard e items, pero mezclarían HTML con JavaScript de servidor y no eliminarían la necesidad de JS para el CRUD dinámico.
- **htmx o Alpine.js**: reducirían JavaScript manual, pero agregan una dependencia conceptual y no resuelven los gráficos ni la exportación a PDF que ya usan librerías específicas.

## Referencias

- `backend/app.js`: montaje de estáticos y páginas.
- `frontend/js/main.js`: `apiFetch` y utilidades compartidas.
- `frontend/pages/*.html`: inclusión de Bootstrap y scripts.
- `docs/ARCHITECTURE.md`, secciones 1 y 2.
