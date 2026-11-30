# Pruebas E2E de navegador

Suite de extremo a extremo que navega la interfaz real de Librería Magna con
Microsoft Edge, usando `playwright-core`. Complementa —no reemplaza— a las
pruebas unitarias, HTTP y de integración descritas en [PRUEBAS.md](PRUEBAS.md).

```powershell
cd backend
npm run test:e2e
```

La suite no descarga navegadores ni necesita PostgreSQL, Docker ni un servidor
levantado a mano: arranca la app Express en el mismo proceso y la navega por
`http://127.0.0.1:<puerto efímero>`.

## 1. Requisitos

- **Node.js 22 o superior** (el runner es `node:test`, sin frameworks extra).
- **Dependencias instaladas**: `cd backend; npm ci`.
- **Microsoft Edge instalado** en la máquina. Se usa el canal
  `msedge` de Playwright, igual que `tools/captura-api.mjs`; no se ejecuta
  `playwright install`.
- **`pg-mem`**, ya declarado en `devDependencies`, para sustituir PostgreSQL.

> El CI actual no instala Edge, por eso `npm test` **no** ejecuta esta suite. El
> script `test` apunta explícitamente a `test/*.test.js`, `test/unit/*.test.js`
> y `test/integration/*.test.js`; `test:e2e` es el único que incluye
> `test/e2e/*.test.js`. Así un PR sin navegador sigue en verde y la suite de
> navegador se corre a demanda o en un job con Edge disponible.

## 2. Cómo se arma el entorno

| Pieza          | Decisión en la suite                                                                                                                                                                                |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Servidor       | `backend/app.js` en proceso, `app.listen(0, '127.0.0.1')` con puerto efímero.                                                                                                                       |
| Base de datos  | `pg-mem` en memoria, inyectada con `setPoolForTests()` de `config/db.js`. El esquema de `database/database.sql` se replica en versión mínima con las restricciones de estado, calificación y email. |
| Sesiones       | `express-session` usa `MemoryStore` porque `NODE_ENV=test`; no hace falta `connect-pg-simple`.                                                                                                      |
| CSRF y límites | En `NODE_ENV=test` la app ya desactiva la verificación CSRF y los límites de peticiones; el frontend igual pide `/api/csrf-token`.                                                                  |
| Navegador      | `chromium.launch({ channel: 'msedge', headless: true })` con `playwright-core`.                                                                                                                     |
| Aislamiento    | Cada test crea su propio `BrowserContext` (cookies y `localStorage` limpios) y la base se vacía en `beforeEach`.                                                                                    |

`pg-mem` no implementa dos construcciones que usa `bookService`: `ILIKE ... ESCAPE`
en la búsqueda y los agregados `FILTER (WHERE ...)` de `getStats`. El pool de la
suite intercepta solo esas dos consultas: traduce la búsqueda y calcula en
JavaScript el resumen completo (incluido el bloque `temporal`, con terminados por
año/mes, páginas, valoraciones por género y racha). El resto del SQL de la
aplicación pasa sin cambios, de modo que los controladores, servicios, rutas,
esquemas y frontend son los de producción. El puente vive en
`backend/test/e2e/app.e2e.test.js` y nunca se carga fuera de esta suite.

## 3. Cobertura

| Test                  | Qué comprueba                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Páginas públicas   | `/` y `/login.html` responden, declaran `lang="es"`, tienen un único `<h1>`, el enlace «Saltar al contenido» y `<main>`/`<footer>`; no hay `pageerror` ni errores de consola o respuestas HTTP 5xx.                                                                                                                                                                                                                             |
| 2. Tema               | El botón de tema alterna `data-theme`, actualiza `meta[name="theme-color"]`, persiste `tema` en `localStorage`, anuncia el cambio con `aria-live` y conserva la preferencia tras recargar (oscuro y vuelta a claro).                                                                                                                                                                                                            |
| 3. Recorrido completo | Usuario sembrado en la base: login real, dashboard con estadísticas, catálogo, búsqueda por título, filtro por estado, alta desde `create-item.html`, edición de estado/calificación desde `edit-item.html`, borrado con el diálogo nativo y logout con sesión invalidada (`/api/auth/me` responde 401). Se contrastan los cambios contra la base.                                                                              |
| 4. Accesibilidad      | Envío vacío del login con `aria-invalid`, `aria-describedby` y foco en el primer error; landmarks (`main`, `header`, `footer`, `nav` etiquetado); enlace de salto operable con Tab/Enter; región `aria-live` del tema; `<dialog>` con `aria-modal`, `aria-labelledby`, foco inicial, trampa de foco con Shift+Tab y devolución del foco al cerrar con Escape; contador del catálogo con `role="status"` y `aria-live="polite"`. |
| 5. Panel de usuarios  | Paginación server-side, búsqueda por correo, filtro por rol, cambio de rol en la página 2, alta/baja y totales que se actualizan con `meta`. |
| 6. Progreso de lectura | Validaciones de páginas y fechas, cálculo de porcentaje, persistencia de `pages_total`/`pages_read`/`started_at`/`finished_at` y contrato de la API con `progress_percent`. |
| 7. Perfil             | «Miembro desde», edición de nombre/avatar, cambio de contraseña con re-login, 401 de la contraseña anterior y estadísticas anuales: tarjeta de terminados del año, comparación interanual y meta anual que cuenta solo el año en curso. |
| 8. Estadísticas anuales | Dashboard con libros de dos años: comparación de terminados (delta), páginas totales y por año, mejor género por valoración y distribución mensual en `frontend/js/stats.js`. |
| 9. Portadas locales | El alta rechaza un archivo que no es imagen, previsualiza un JPEG con `data:` y sube la portada; la tarjeta la muestra desde `/api/books/:id/cover` con MIME y caché privada; otro usuario recibe 404; desde la edición se borra la portada, se elimina el archivo del disco y la tarjeta vuelve al placeholder. |

Las pruebas usan `node:assert/strict` y esperas explícitas de Playwright
(`waitForSelector`, `waitForFunction`, `waitForURL`), sin `sleep` fijos.

## 4. Opciones

| Variable      | Por defecto | Uso                                                                            |
| ------------- | ----------- | ------------------------------------------------------------------------------ |
| `E2E_CHANNEL` | `msedge`    | Canal de navegador instalado. Por ejemplo `chrome` si Edge no está disponible. |
| `E2E_HEADED`  | desactivado | `1` muestra el navegador; útil para depurar una espera.                        |

```powershell
# Usar Chrome instalado y ver la ventana mientras corre la suite
$env:E2E_CHANNEL = 'chrome'
$env:E2E_HEADED = '1'
npm run test:e2e
```

Para ejecutar un único test por nombre:

```powershell
cd backend
node --test --test-name-pattern="recorrido completo" "test/e2e/*.test.js"
```

## 5. Problemas frecuentes

| Síntoma                                                | Causa y solución                                                                                                                 |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `No se pudo iniciar el navegador con channel "msedge"` | Edge no está instalado o Playwright no lo encuentra. Instalá Microsoft Edge, o probá `E2E_CHANNEL=chrome`.                       |
| `Executable doesn't exist`                             | El canal elegido no corresponde a un navegador instalado. `playwright-core` no descarga binarios.                                |
| Timeout en `waitForURL` después del login              | Revisá que el puerto efímero no esté bloqueado por un firewall local; la suite solo escucha en `127.0.0.1`.                      |
| Timeout al cargar una página                           | Un recurso local puede estar sirviéndose lento; corré con `E2E_HEADED=1` y mirá la pestaña de red.                               |
| Falla `pg-mem` con una consulta nueva                  | El puente de `test/e2e/app.e2e.test.js` debe cubrir la construcción no soportada; agregá la traducción mínima y documentala acá. |

## 6. Alcance

La suite valida comportamiento funcional y accesibilidad básica en un navegador
real. Quedan fuera:

- Regresión visual pixel a pixel (las capturas de `docs/screenshots` se generan
  aparte).
- Google OAuth con credenciales reales.
- Pruebas de carga o rendimiento.
- PostgreSQL real, Docker y despliegue; eso lo cubren la suite de integración y
  el CI descritos en [PRUEBAS.md](PRUEBAS.md).
- La lista de deseos (`/wishlist.html`) todavía no tiene recorrido E2E: la VPS de
  implementación no dispone de Microsoft Edge. El CRUD, la propiedad por usuario
  y las validaciones quedan cubiertos por `test/integration/wishlist.test.js`;
  el recorrido visual puede agregarse en la PC, donde la suite E2E sí corre.
