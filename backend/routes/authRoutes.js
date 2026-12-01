// ============================================================
// routes/authRoutes.js
// Rutas de autenticación + Google OAuth
// ============================================================
const express = require('express');
const passport = require('passport');
const authController = require('../controllers/authController');
const { asyncHandler } = require('../controllers/helpers');
const { requireAuth } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { registro, login, passwordActualizar, perfilActualizar } = require('../schemas');

const router = express.Router();

// Registro y login tradicional
router.post('/register', validateBody(registro), asyncHandler(authController.register));
router.post('/login', validateBody(login), asyncHandler(authController.login));
router.post('/logout', authController.logout);
router.get('/me', requireAuth, authController.me);

// Perfil del usuario autenticado
router.put(
  '/profile',
  requireAuth,
  validateBody(perfilActualizar),
  asyncHandler(authController.updateProfile)
);

// Cambio de contraseña de la propia cuenta
router.put(
  '/password',
  requireAuth,
  validateBody(passwordActualizar),
  asyncHandler(authController.updatePassword)
);

// ---------- Google OAuth 2.0 ----------
// Verificar si Google está configurado
router.get('/google/status', (req, res) => {
  const configured = !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  res.json({ configured });
});

// Iniciar flujo de Google OAuth
router.get('/google', (req, res, next) => {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    return res.status(503).json({
      error:
        'Google Login no está configurado. Agrega GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET al archivo .env',
    });
  }
  return passport.authenticate('google', {
    scope: ['profile', 'email'],
    prompt: 'select_account',
  })(req, res, next);
});

// Callback de Google después de autenticar
router.get(
  '/google/callback',
  (req, res, next) => {
    if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
      return res.status(503).json({
        error:
          'Google Login no está configurado. Agrega GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET al archivo .env',
      });
    }
    return passport.authenticate('google', { failureRedirect: '/login.html?error=google' })(
      req,
      res,
      next
    );
  },
  // Autenticación exitosa: regenera la sesión antes de guardar el usuario.
  asyncHandler(authController.googleCallback)
);

module.exports = router;
