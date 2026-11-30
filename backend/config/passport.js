// ============================================================
// config/passport.js
// Configuración de Passport.js para Google OAuth 2.0.
//
// La estrategia y su verificación viven en `services/googleLink.js`:
// acá solo se registran con el pool real. `state: true` se elige en el
// constructor de la estrategia (ver el comentario del servicio).
// ============================================================
const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const pool = require('./db');
const { opcionesEstrategia, verificarGoogle } = require('../services/googleLink');

// Solo configurar Google si hay credenciales en .env
if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
  passport.use(
    new GoogleStrategy(
      opcionesEstrategia({
        clientID: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      }),
      (_accessToken, _refreshToken, profile, done) => verificarGoogle(pool, profile, done)
    )
  );
}

// Serializar usuario para la sesión
passport.serializeUser((user, done) => done(null, user.id));
passport.deserializeUser(async (id, done) => {
  try {
    const result = await pool.query(
      'SELECT id, name, email, role, avatar_url, created_at FROM users WHERE id = $1',
      [id]
    );
    done(null, result.rows[0]);
  } catch (err) {
    done(err, null);
  }
});

module.exports = passport;
