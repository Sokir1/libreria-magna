// ============================================================
// app.js
// Aplicación Express: seguridad, logs, cuerpo, sesión, Passport,
// estáticos, rutas y manejo central de errores.
//
// Orden deliberado:
//   1. seguridad (cabeceras, compresión, cookies, trust proxy)
//   2. logs estructurados (asigna req.log y req.id)
//   3. límite global de peticiones
//   4. parsers de cuerpo (100 KB)
//   5. sesión persistente + Passport
//   6. CSRF (token y verificación)
//   7. estáticos con caché
//   8. rutas de la API y páginas
//   9. 404 JSON y manejador de errores central
// ============================================================
const path = require('path');
const express = require('express');
const passport = require('./config/passport');
const { config } = require('./config/env');
const { logger, requestLogger } = require('./lib/logger');
const { middlewareDeMetricas } = require('./lib/metrics');
const { construirMiddlewareSesion } = require('./lib/sessionStore');
const {
  aplicarConfiguracionSegura,
  helmetMiddleware,
  compressionMiddleware,
  cookieParserMiddleware,
  bodyParsers,
} = require('./middleware/security');
const { globalLimiter, loginLimiter, registerLimiter, writeLimiter } = require('./middleware/rateLimit');
const { emitirTokenCsrf, csrfProtection } = require('./middleware/csrf');
const { notFound } = require('./middleware/notFound');

const authRoutes = require('./routes/authRoutes');
const bookRoutes = require('./routes/bookRoutes');
const loanRoutes = require('./routes/loanRoutes');
const wishlistRoutes = require('./routes/wishlistRoutes');
const userRoutes = require('./routes/userRoutes');
const docsRoutes = require('./routes/docsRoutes');
const opsRoutes = require('./routes/opsRoutes');

const app = express();

// ---------- 1. Seguridad base ----------
aplicarConfiguracionSegura(app);
app.use(helmetMiddleware);
app.use(compressionMiddleware);
app.use(cookieParserMiddleware);

// ---------- 2. Logs y requestId ----------
app.use(requestLogger);

// Contador e histograma de peticiones para GET /api/metrics. Se registra
// antes de las rutas para observar también 404 y respuestas de error.
app.use(middlewareDeMetricas);

// Documentación montada antes del límite global: swagger-ui-express sirve su
// UI y sus recursos desde /api/docs, así que quedan exentos del cupo de 300
// peticiones cada 15 minutos por el orden de montaje, no por un predicado.
app.use('/api', docsRoutes);

// ---------- 3. Límite global ----------
app.use(globalLimiter);

// ---------- 4. Cuerpo de las peticiones ----------
app.use(bodyParsers);

// ---------- 5. Sesión y Passport ----------
app.use(construirMiddlewareSesion());
app.use(passport.initialize());
app.use(passport.session());

// ---------- 6. CSRF ----------
// El emisor del token queda antes del guard para poder responder sin token.
app.get('/api/csrf-token', emitirTokenCsrf);
app.use(csrfProtection);

// ---------- 7. Estáticos ----------
const frontendDir = path.join(__dirname, '..', 'frontend');
const opcionesEstaticos = {
  etag: true,
  maxAge: config.isProduction ? '1d' : 0,
  fallthrough: true,
  dotfiles: 'ignore',
  index: false,
};

app.use('/css', express.static(path.join(frontendDir, 'css'), opcionesEstaticos));
app.use('/js', express.static(path.join(frontendDir, 'js'), opcionesEstaticos));
app.use('/assets', express.static(path.join(frontendDir, 'assets'), opcionesEstaticos));

// ---------- 8. Rutas de la API ----------
// Liveness: barato, sin base de datos. Readiness y métricas viven en
// routes/opsRoutes.js para mantener este archivo mínimo.
app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
app.use('/api', opsRoutes);

// Límites específicos antes de entrar a cada router.
app.use('/api/auth/login', loginLimiter);
app.use('/api/auth/register', registerLimiter);

app.use('/api/auth', authRoutes);
// Rutas con datos del usuario: quedan detrás del guard CSRF global montado en
// el paso 6, igual que books y users. El guard solo exime GET/HEAD/OPTIONS y
// las rutas de salud, token y callback de Google.
app.use('/api/books', writeLimiter, bookRoutes);
app.use('/api/loans', writeLimiter, loanRoutes);
app.use('/api/wishlist', writeLimiter, wishlistRoutes);
app.use('/api/users', userRoutes);

// 404 JSON para cualquier ruta de API no reconocida.
app.use('/api', notFound);

// ---------- 9. Páginas HTML ----------
const pagesDir = path.join(frontendDir, 'pages');

app.get('/', (_req, res) => res.sendFile(path.join(pagesDir, 'index.html')));

app.get('/:page.html', (req, res) => {
  const page = req.params.page;
  if (!/^[a-z-]+$/.test(page)) {
    return res.status(400).json({ error: 'Nombre de pagina invalido' });
  }

  // Defensa en profundidad contra path traversal (CWE-22): además de la
  // validación anterior, resolvemos la ruta final y exigimos que quede dentro
  // de pagesDir. Si esa validación se relajara en el futuro, esta comprobación
  // sigue impidiendo servir archivos fuera del directorio de páginas.
  const archivo = path.resolve(pagesDir, `${page}.html`);
  if (!archivo.startsWith(pagesDir + path.sep)) {
    return res.status(400).json({ error: 'Nombre de pagina invalido' });
  }

  res.sendFile(archivo, (err) => {
    if (err && !res.headersSent) {
      res.status(404).json({ error: 'Pagina no encontrada' });
    }
  });
});

app.use(notFound);

// ---------- Manejo central de errores ----------
// No se filtra el stack ni el mensaje interno de un 500 en producción.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  const log = req.log || logger;
  const estado = Number.isInteger(err.status)
    ? err.status
    : Number.isInteger(err.statusCode)
      ? err.statusCode
      : 500;

  let mensaje;
  if (err.type === 'entity.parse.failed') {
    mensaje = 'El cuerpo de la solicitud no es JSON válido';
  } else if (err.type === 'entity.too.large') {
    mensaje = 'El cuerpo de la solicitud supera el límite permitido (100 KB)';
  } else if (estado >= 500) {
    mensaje = config.isProduction
      ? 'Error interno del servidor'
      : err.message || 'Error interno del servidor';
  } else {
    mensaje = err.message || 'Solicitud inválida';
  }

  const contexto = {
    requestId: req.id || null,
    statusCode: estado,
    metodo: req.method,
    ruta: req.originalUrl,
  };

  if (estado >= 500) {
    log.error({ ...contexto, err }, 'Error interno procesando la solicitud');
  } else {
    // En los 4xx el stack no aporta: alcanza con el mensaje y el código.
    log.warn({ ...contexto, mensaje: err.message, codigo: err.code }, 'Solicitud rechazada');
  }

  res.status(estado).json({
    error: mensaje,
    requestId: req.id || null,
  });
});

module.exports = app;
