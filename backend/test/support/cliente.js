// ============================================================
// test/support/cliente.js
// Cliente HTTP de pruebas sobre supertest.
//
// - Mantiene las cookies de sesión (agente de supertest).
// - Obtiene el token CSRF de GET /api/csrf-token y lo envía en la
//   cabecera x-csrf-token en cada método mutante.
// - Acepta una app de Express o una URL base: la misma interfaz sirve
//   para la app en proceso y para la app levantada con la configuración
//   real en otro proceso (security.test.js).
// ============================================================
const request = require('supertest');

const METODOS_CON_TOKEN = new Set(['post', 'put', 'patch', 'delete']);

/**
 * Crea un cliente con cookie jar y CSRF aplicado.
 * @param {import('express').Express|string} objetivo App de Express o URL base.
 */
function crearCliente(objetivo) {
  const agente = request.agent(objetivo);
  let tokenCsrf = null;

  /** Pide el token una vez y lo reutiliza; `forzar` pide uno nuevo. */
  async function obtenerTokenCsrf({ forzar = false } = {}) {
    if (!tokenCsrf || forzar) {
      const respuesta = await agente.get('/api/csrf-token');
      if (respuesta.status !== 200 || typeof respuesta.body.csrfToken !== 'string') {
        throw new Error(
          `No se pudo obtener el token CSRF (HTTP ${respuesta.status}). ` +
            'GET /api/csrf-token debe responder 200 con { csrfToken }.'
        );
      }
      tokenCsrf = respuesta.body.csrfToken;
    }
    return tokenCsrf;
  }

  async function enviar(metodo, ruta, cuerpo, opciones = {}) {
    // El token se pide ANTES de crear la petición: el agente adjunta las
    // cookies al construirla, así que la cookie CSRF tiene que existir.
    let token = null;
    if (METODOS_CON_TOKEN.has(metodo) && opciones.csrf !== false) {
      token = await obtenerTokenCsrf({ forzar: opciones.refrescarCsrf === true });
    }

    const peticion = agente[metodo](ruta);
    if (token) {
      peticion.set('x-csrf-token', token);
    }

    if (cuerpo !== undefined) {
      peticion.send(cuerpo);
    }

    // supertest devuelve un thenable que se resuelve con la respuesta.
    return await peticion;
  }

  async function iniciarSesion(email, password) {
    return enviar('post', '/api/auth/login', { email, password });
  }

  async function registrar(datos) {
    return enviar('post', '/api/auth/register', datos);
  }

  async function cerrarSesion() {
    return enviar('post', '/api/auth/logout', {});
  }

  return {
    agente,
    obtenerTokenCsrf,
    iniciarSesion,
    registrar,
    cerrarSesion,
    get: (ruta) => enviar('get', ruta, undefined),
    post: (ruta, cuerpo, opciones) => enviar('post', ruta, cuerpo, opciones),
    put: (ruta, cuerpo, opciones) => enviar('put', ruta, cuerpo, opciones),
    patch: (ruta, cuerpo, opciones) => enviar('patch', ruta, cuerpo, opciones),
    delete: (ruta, opciones) => enviar('delete', ruta, undefined, opciones),
  };
}

module.exports = { crearCliente };
