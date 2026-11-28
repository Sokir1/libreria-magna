// ============================================================
// eslint.config.js
// Configuración de ESLint 9 (flat config) para Librería Magna.
//
// Criterio: los errores reales bloquean (`error`) y las cuestiones de
// estilo o limpieza solo advierten (`warn`). Así `npm run lint` puede
// usarse hoy sobre el código existente sin reescribirlo ni bloquear al
// equipo, y a la vez detecta bugs que sí importan.
//
// No se activa `js.configs.recommended` completo a propósito: incluye
// reglas de estilo/robustez que hoy generarían errores en código válido.
// La lista de abajo es explícita para que el contrato sea legible.
// ============================================================
const globals = require('globals');

// Funciones compartidas por los scripts del frontend. Se declaran en
// `frontend/js/main.js` y se consumen desde auth.js, books.js, admin.js y
// profile.js. Al ser scripts clásicos comparten el scope global, por lo que
// ESLint debe conocerlas para no inventar errores de `no-undef`.
const globalsAppFrontend = {
  escapeHTML: 'readonly',
  showAlert: 'readonly',
  apiFetch: 'readonly',
  requireSession: 'readonly',
  logout: 'readonly',
  badgeDeEstado: 'readonly',
  estrellasHTML: 'readonly',
  portadaHTML: 'readonly',
  initDarkMode: 'readonly',
  toggleDarkMode: 'readonly',
  renderNavbar: 'readonly',
  renderFooter: 'readonly',
  // `cargarLibros` se declara dentro de un `if` en books.js y se referencia
  // desde fuera de ese bloque. En un script clásico el navegador la expone
  // globalmente (comportamiento histórico de JavaScript), pero el análisis
  // de scope de ESLint no lo refleja; se declara para evitar un falso error.
  cargarLibros: 'readonly',
};

// Reglas comunes al backend y al frontend.
const reglasComunes = {
  // ---------- Errores reales: bloquean el lint ----------
  // Estas reglas atrapan bugs de ejecución, no preferencias de estilo.
  'no-undef': 'error',
  'no-unreachable': 'error',
  'no-dupe-keys': 'error',
  'no-func-assign': 'error',
  'valid-typeof': 'error',
  // Los bucles `while (true)` son un patrón deliberado y frecuente;
  // solo interesa detectar condiciones constantes en `if`/ternarios.
  'no-constant-condition': ['error', { checkLoops: false }],
  'no-async-promise-executor': 'error',
  // `require-atomic-updates` se degrada a `warn` (no a `off`) porque detecta
  // un patrón válido y muy común en Express: asignar `req.session.user` o
  // `process.exitCode` después de un `await`. Esos accesos son secuenciales y
  // no hay carrera real, pero la regla no puede distinguirlo y bloquearía el
  // lint de código correcto. Queda visible como advertencia para revisarla.
  'require-atomic-updates': 'warn',

  // ---------- Estilo y limpieza: solo advierten ----------
  // El objetivo es no bloquear al equipo: estas reglas se pueden resolver
  // en una limpieza posterior sin impedir commits ni ejecutar `npm run lint`.
  // `argsIgnorePattern` permite marcar parámetros intencionalmente sin usar
  // (por ejemplo `_req` o `_next` en middlewares de Express).
  'no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
  // `console.log` queda como aviso para que no se cuele en producción;
  // `warn` y `error` se permiten porque son el canal de diagnóstico legítimo.
  'no-console': ['warn', { allow: ['warn', 'error'] }],
  'prefer-const': 'warn',
  // `smart` tolera `== null` y comparaciones deliberadas con `typeof`,
  // que son idiomáticas y no ocultan bugs.
  eqeqeq: ['warn', 'smart'],
  'no-var': 'warn',
};

module.exports = [
  {
    // Rutas ignoradas. Son relativas a este archivo (backend/); la variante
    // `../frontend/assets` cubre el caso de ejecutar ESLint desde backend
    // apuntando explícitamente al frontend.
    ignores: ['node_modules/', 'coverage/', 'frontend/assets/', '../frontend/assets/'],
  },
  {
    // Backend: CommonJS que corre sobre Node 22. Se excluye el frontend para
    // que no herede los globals de Node (por ejemplo `process`).
    files: ['**/*.js'],
    ignores: ['frontend/js/**', '../frontend/js/**'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'commonjs',
      globals: {
        ...globals.node,
      },
    },
    rules: reglasComunes,
  },
  {
    // Frontend: scripts clásicos (no módulos) cargados con <script> desde
    // las páginas HTML. Sobrescribe `sourceType` y agrega los globals del
    // navegador para que `document`, `window`, `fetch`, `localStorage`,
    // `alert`, etc. no generen falsos `no-undef`.
    //
    // Se declaran las dos variantes de ruta porque ESLint resuelve los
    // patrones según su `basePath`: `../frontend/js` cuando la configuración
    // vive en backend/ y `frontend/js` si se ejecuta desde la raíz con
    // `--config backend/eslint.config.js`.
    files: ['../frontend/js/**/*.js', 'frontend/js/**/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'script',
      globals: {
        ...globals.browser,
        ...globalsAppFrontend,
        // Chart.js se carga por CDN en dashboard.html.
        Chart: 'readonly',
      },
    },
    rules: reglasComunes,
  },
];
