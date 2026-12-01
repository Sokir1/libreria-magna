// ============================================================
// services/googleLink.js
// Vínculo entre una cuenta local y Google OAuth 2.0.
//
// La estrategia se configura acá (no en `config/passport.js`) para
// poder probarla sin Passport ni red:
//   - `state: true` va en el CONSTRUCTOR de la estrategia; puesto en
//     `passport.authenticate` no emite ni verifica nada (el almacén de
//     state por defecto es nulo).
//   - una cuenta local con contraseña no se autentica desde Google:
//     se rechaza con `google_exists` y se le pide usar su clave.
// Sin callback propio: Passport llama a `req.logIn` con el usuario que
// devuelve la verificación.
// ============================================================
'use strict';

// Marca que usan las cuentas creadas desde Google: nunca tuvieron clave
// local, así que vincularlas es seguro.
const SIN_PASSWORD_GOOGLE = 'GOOGLE_AUTH_NO_PASSWORD';

/**
 * Indica si la cuenta puede iniciar sesión con Google. Solo las cuentas
 * creadas por ese flujo (sin contraseña local) son vinculables.
 *
 * @param {{password?: string}|null|undefined} usuario Fila de `users`.
 * @returns {boolean}
 */
function puedeVincularGoogle(usuario) {
  return Boolean(usuario) && usuario.password === SIN_PASSWORD_GOOGLE;
}

/**
 * Opciones del constructor de `GoogleStrategy`.
 *
 * @param {{clientID: string, clientSecret: string}} credenciales
 * @returns {{clientID: string, clientSecret: string, callbackURL: string, state: boolean}}
 */
function opcionesEstrategia({ clientID, clientSecret }) {
  return {
    clientID,
    clientSecret,
    callbackURL: '/api/auth/google/callback',
    // Respeta X-Forwarded-Proto detrás de proxies TLS (TRUST_PROXY).
    proxy: true,
    // Activa el almacén de state en la sesión (anti login-CSRF).
    state: true,
  };
}

/**
 * Verificación del perfil de Google: busca la cuenta, la crea si el correo
 * es nuevo y rechaza las cuentas locales con contraseña.
 *
 * @param {{query: Function}} pool Pool de PostgreSQL o doble de pruebas.
 * @param {object} profile Perfil normalizado por Passport.
 * @param {(error: Error|null, usuario?: object|false, info?: object) => void} done
 * @returns {Promise<void>}
 */
async function verificarGoogle(pool, profile, done) {
  try {
    const entradaCorreo = Array.isArray(profile?.emails) ? profile.emails[0] : null;
    const correoCrudo = typeof entradaCorreo?.value === 'string' ? entradaCorreo.value.trim() : '';
    if (!correoCrudo) {
      return done(null, false, { message: 'google_no_email' });
    }
    if (entradaCorreo?.verified === false || profile?._json?.email_verified === false) {
      return done(null, false, { message: 'google_unverified_email' });
    }

    const email = correoCrudo.toLowerCase();
    const nombreCrudo = typeof profile?.displayName === 'string' ? profile.displayName.trim() : '';
    const name = (nombreCrudo || email.split('@')[0] || 'Lector').slice(0, 120);

    const consulta = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
    let user = consulta.rows[0];

    if (user) {
      if (!puedeVincularGoogle(user)) {
        return done(null, false, { message: 'google_exists' });
      }
      return done(null, user);
    }

    const alta = await pool.query(
      `INSERT INTO users (name, email, password, role, avatar_url)
       VALUES ($1, $2, $3, 'user', $4)
       RETURNING id, name, email, role, avatar_url, created_at`,
      [name, email, SIN_PASSWORD_GOOGLE, profile.photos?.[0]?.value || '']
    );
    user = alta.rows[0];

    return done(null, user);
  } catch (err) {
    return done(err, null);
  }
}

module.exports = {
  SIN_PASSWORD_GOOGLE,
  puedeVincularGoogle,
  opcionesEstrategia,
  verificarGoogle,
};
