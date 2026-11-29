# Informe · Rediseño de experiencia de frontend

**Proyecto:** Librería Magna  
**Alcance:** `frontend/**` (páginas, CSS, JavaScript y assets). No se modificaron `backend/**` ni `README.md`.

## Resumen

Se reemplazó la capa visual basada en Bootstrap y CDNs por un sistema de diseño propio en CSS y JavaScript vanilla, sin build. La identidad clásica se conserva con tipografía serif local, tema claro cálido y oscuro cálido, y las imágenes de arte del proyecto. El sitio ahora tiene estados de carga, error y vacío sistemáticos, navegación por teclado, foco visible, formularios con validación accesible, confirmaciones con `<dialog>` y avisos con `aria-live`.

## Qué se hizo

### Cliente HTTP y componentes

- `js/api.js`: cliente único con base `/api`, `credentials: 'same-origin'`, `Content-Type: application/json`, timeout de 10 s con `AbortController`, reintento único ante errores de red, normalización de errores en `ApiError` (`status`, `message`, `requestId`, `detalles`) y manejo central de sesión expirada.
- El token CSRF se consulta en `GET /api/csrf-token` y se envía en `x-csrf-token` en métodos mutantes. Si el endpoint responde `404` (estado actual del backend), se marca como no disponible y la petición continúa sin token. También se reintenta una vez si un `403` indica un problema de CSRF.
- Ante `401`, se limpia el estado local y se redirige una sola vez a `login.html?redirect=<ruta>&expirado=1`; las rutas de login/registro y las consultas de sesión de la portada no entran en ese flujo.
- `js/ui.js`: `toast()` con región `aria-live="polite"`, autocierre y botón de cierre; `confirmar()` con `<dialog>` nativo, `aria-modal`, foco atrapado, Escape y restauración de foco; `skeleton()` para tarjetas y tablas; `emptyState()`; `setLoading()`; `formatearFecha()`; `formatearRating()` con estrellas y `aria-label`; validación de campos con `aria-invalid`/`aria-describedby`; placeholder local de portada.

### Catálogo

- Búsqueda con debounce de 300 ms y cancelación de la petición anterior mediante `AbortController`.
- Filtros por estado con `aria-pressed`.
- Paginación local visible (anterior/siguiente y «Página X de Y») sin recargar, contador «Mostrando X–Y de N».
- Preferencia de 6, 8 o 12 libros por página persistida en `localStorage`.
- Tarjetas con portada, estado, calificación accesible, notas recortadas y acciones de edición/eliminación.
- La exportación con jsPDF se reemplazó por **Imprimir catálogo**, que usa la impresión nativa y permite guardar como PDF sin dependencias externas.

### Panel de administración y perfil

- Tabla de usuarios paginada, con roles, confirmación de cambio de rol, confirmación de baja, feedback por `toast` y región de estado para lectores de pantalla.
- Perfil con datos de sesión, estadísticas y preferencias locales (meta de lectura anual y libros por página) con validación por campo. La meta se refleja en una barra de progreso.

### Accesibilidad y semántica

- Las 9 páginas usan `lang="es"`, un único `h1`, jerarquía de encabezados sin saltos, `header`/`nav`/`main`/`footer`, enlace «Saltar al contenido» y foco programático en `main`.
- Formularios con `<label for>`, `autocomplete`, `required`, mensajes con `aria-live` y `aria-describedby`; botones de icono con `aria-label`; imágenes con `alt` descriptivo o `alt=""`; portadas con fallback local.
- Foco visible global con anillo de 2 px y `outline-offset: 2px`; `prefers-reduced-motion` desactiva animaciones y desplazamientos suaves.
- Contraste AA verificado sobre los pares de tokens principales (texto, texto suave, texto tenue, primario, insignias y alertas) en ambos temas.

### Diseño

- Tokens consolidados en `:root` y `[data-theme="dark"]` (colores, espaciados, radios, sombras, tipografía y transiciones).
- Grillas responsivas: catálogo de 1 columna en móvil, 2 en tablet, 3 en desktop y 4 en pantallas amplias. En móvil las tarjetas pasan a un formato horizontal compacto.
- Estados hover/focus/active/disabled, skeletons con shimmer y transiciones de hasta 200 ms.
- Tema oscuro cálido conservado y tema claro reformulado en tonos crema para mantener la identidad clásica; la preferencia se guarda en `localStorage` y el primer arranque respeta `prefers-color-scheme`. Se migra la antigua clave `darkMode`.
- Se eliminaron Bootstrap, Chart.js, jsPDF y Google Fonts por CDN. Las fuentes se sirven localmente (WOFF2) y las imágenes de fondo/portada son derivados optimizados de los recursos existentes.

### Editor de portadas

- `create-item.html` y `edit-item.html` incluyen vista previa de la portada, validación de URL `http(s)` o ruta local, mensaje de error por campo y fallback a `assets/img/portada-placeholder.svg` ante errores de carga.
- El editor conserva géneros existentes que no figuran en la lista de opciones, sin perder datos.

## Archivos

**Creados**

- `frontend/js/api.js`
- `frontend/js/ui.js`
- `frontend/js/tema-inicial.js`
- `frontend/assets/fonts/` (4 WOFF2 + `LEEME.md`)
- `frontend/assets/img/favicon.svg`
- `frontend/assets/img/portada-placeholder.svg`
- `frontend/assets/img/fondos/` (7 fondos optimizados)
- `frontend/assets/img/portadas/` (9 portadas optimizadas)

**Modificados**

- `frontend/js/main.js`, `auth.js`, `books.js`, `admin.js`, `profile.js`
- `frontend/pages/index.html`, `login.html`, `register.html`, `dashboard.html`, `items.html`, `create-item.html`, `edit-item.html`, `admin.html`, `profile.html`
- `frontend/css/styles.css`, `frontend/css/dark-theme.css`

**Evidencias**

- `docs/screenshots/` y este informe.

## Verificación ejecutada

- `node --check` sobre los 8 archivos JavaScript del frontend: **OK**.
- `npm test` en `backend/`: **5/5 pruebas OK** (health, página y assets, API privada, validación de registro, CORS).
- Backend real levantado con PostgreSQL 16 en Docker y frontend servido por Express.
- Navegación con `playwright-core` y Edge instalado (`chromium.launch({ channel: 'msedge' })`):
  - 9 páginas cargan con estado 200, un solo `h1`, sin IDs duplicados, sin campos sin etiqueta y sin imágenes sin `alt`.
  - Sin peticiones externas: no quedan CDNs ni frameworks.
  - Login vacío/incorrecto, registro, redirección por `401`, cierre de sesión con confirmación y persistencia de tema.
  - Búsqueda con debounce, filtros, paginación sin recarga, contador y preferencia de tamaño de página.
  - Confirmación con `<dialog>`: `aria-modal`, foco atrapado en ambos sentidos y cierre con Escape.
  - Crear, editar y eliminar un libro desde la UI, incluida la conservación de un género no listado.
  - Validación de URL de portada y fallback local.
  - Validación de preferencias del perfil y persistencia en `localStorage`.
  - Panel de administración: carga, paginación visible, cancelación de cambio de rol y baja de un usuario temporal con confirmación.
  - Móvil (390 px), tablet (800 px), desktop (1280 px) y pantalla amplia (1440 px) con 1, 2, 3 y 4 columnas respectivamente.
  - Skip link como primer foco, foco visible de 2 px, menú móvil con `aria-expanded` y Escape.
  - `prefers-reduced-motion` desactiva el shimmer y `prefers-color-scheme` define el primer tema.
  - Token CSRF simulado: la cabecera `x-csrf-token` se envía correctamente en el login. La tolerancia al `404` se verificó con el backend real.
  - Reintento único ante error de red: primera petición abortada, segunda exitosa.
- Resultado final de la suite Playwright: **32 comprobaciones, todas correctas** tras ajustar una expectativa de la propia prueba (la contraseña de 4 caracteres se bloquea en cliente antes de llamar a la API, que es el comportamiento esperado).

## Capturas

Todas en `docs/screenshots/`, con Edge a 1440 px de ancho salvo la móvil.

| Archivo | Contenido |
| --- | --- |
| `login-claro.png`, `login-oscuro.png` | Inicio de sesión en ambos temas. |
| `catalogo-claro.png`, `catalogo-oscuro.png` | Catálogo con búsqueda, filtros y paginación. |
| `detalle-claro.png`, `detalle-oscuro.png` | Ficha/edición de un libro con vista previa de portada. |
| `admin-claro.png`, `admin-oscuro.png` | Panel de administración con tabla y paginación. |
| `panel-claro.png`, `panel-oscuro.png` | Dashboard de biblioteca (extra). |
| `catalogo-movil-claro.png` | Catálogo móvil a 390 px (extra). |

No existe una página de detalle independiente en la aplicación; la captura de «detalle» corresponde a `edit-item.html?id=1`, que muestra la ficha completa y el editor.

## Ajustes necesarios en el backend

1. **Endpoint CSRF pendiente.** El cliente consulta `GET /api/csrf-token`, que hoy responde `404`. El frontend tolera la ausencia y envía las mutaciones sin token. Cuando otra tarea lo agregue, el cliente usará automáticamente el token si la respuesta es `{ csrfToken }`, `{ token }` o `{ data: { csrfToken } }`, y lo enviará en `x-csrf-token`. El backend debe validar esa cabecera en `POST`/`PUT`/`PATCH`/`DELETE` y devolver `403` con un mensaje que mencione CSRF/token para el reintento automático.
2. **Paginación.** El backend devuelve listas planas (`{ books }`, `{ users }`). El frontend tolera además `{ data, meta }` y arrays planos, y pagina localmente. No es obligatorio cambiar el backend, pero si se agrega paginación del servidor, el cliente ya acepta `meta`.
3. **`GET /api/auth/me` no expone `created_at`.** El perfil oculta «Miembro desde» en lugar de inventar una fecha. Si se quiere mostrar, el endpoint puede incluir `created_at` en `user`.
4. **Entorno local.** Para verificar sesiones por HTTP fue necesario iniciar el backend con `NODE_ENV=development` (el entorno de la sesión define `NODE_ENV=production`; `.env` no sobrescribe variables ya definidas). No es un cambio de código del frontend ni del backend.

## Limitaciones de la verificación

- No se pudo probar el endpoint CSRF real porque no existe todavía; se verificó con una ruta simulada y con la tolerancia al `404` del backend real.
- El timeout de 10 s no se esperó de forma artificial; se verificó el reintento por error de red y la implementación con `AbortController`.
- El login con Google no se probó porque no hay credenciales OAuth configuradas; el estado «no configurado» está cubierto en la interfaz.
- `npm test` no cubre controladores/servicios/base de datos; esa cobertura pertenece a otras tareas.
