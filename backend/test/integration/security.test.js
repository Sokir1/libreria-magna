// ============================================================
// test/integration/security.test.js
// Cabeceras de helmet, permisos de administración, CSRF y límite de
// intentos de login.
//
// CSRF y rate limiting se desactivan solos con NODE_ENV=test
// (middleware/csrf.js:45 y middleware/rateLimit.js:31), así que las
// pruebas que los ejercitan levantan la app en OTRO proceso con
// NODE_ENV=development y la misma base de pruebas. Ese proceso usa la
// configuración real: cookie CSRF double-submit, sesión en PostgreSQL
// y límites activos.
// ============================================================
process.env.NODE_ENV = 'test';

const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const {
  disponible,
  motivoSkip,
  passwordPorDefecto,
  prepararSuite,
  limpiar,
  crearUsuario,
  emailUnico,
  consulta,
  cerrarBase,
} = require('../support/db');
const request = require('supertest');
const app = require('../../app');
const poolApp = require('../../config/db');
const { crearCliente } = require('../support/cliente');

const skip = motivoSkip;
const RAIZ_BACKEND = path.resolve(__dirname, '..', '..');

// La app real corre en un proceso aparte para que config/env.js no vea
// NODE_TEST_CONTEXT (que fuerza NODE_ENV=test y desactiva CSRF y límites).
const CODIGO_APP_CONFIG_REAL = `
  const http = require('node:http');
  const app = require('./app');
  const server = http.createServer(app);
  server.listen(0, '127.0.0.1', () => {
    process.stdout.write('LISTO:' + server.address().port + '\\n');
  });
  const cerrar = () => server.close(() => process.exit(0));
  process.on('SIGTERM', cerrar);
  process.on('SIGINT', cerrar);
`;

let procesoReal = null;
let baseUrl = null;

function esperarArranque(proceso) {
  return new Promise((resolver, rechazar) => {
    let salida = '';
    let errores = '';

    const limite = setTimeout(() => {
      proceso.kill();
      rechazar(
        new Error(`La app con configuración real no escuchó en 30 s. stderr: ${errores.slice(-2000)}`)
      );
    }, 30_000);

    proceso.stdout.setEncoding('utf8');
    proceso.stderr.setEncoding('utf8');

    proceso.stdout.on('data', (trozo) => {
      salida += trozo;
      const coincidencia = salida.match(/LISTO:(\d+)/);
      if (coincidencia && !baseUrl) {
        clearTimeout(limite);
        baseUrl = `http://127.0.0.1:${coincidencia[1]}`;
        resolver(baseUrl);
      }
    });

    proceso.stderr.on('data', (trozo) => {
      errores += trozo;
    });

    proceso.once('exit', (codigo) => {
      clearTimeout(limite);
      rechazar(
        new Error(
          `La app con configuración real terminó antes de escuchar (código ${codigo}). stderr: ${errores.slice(-2000)}`
        )
      );
    });
  });
}

async function arrancarAppConfigReal() {
  const proceso = spawn(process.execPath, ['-e', CODIGO_APP_CONFIG_REAL], {
    cwd: RAIZ_BACKEND,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      NODE_TEST_CONTEXT: '',
      LOG_LEVEL: 'silent',
      SESSION_SECRET: process.env.SESSION_SECRET,
      DATABASE_URL: process.env.DATABASE_URL,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  procesoReal = proceso;
  await esperarArranque(proceso);
}

async function detenerAppConfigReal() {
  if (!procesoReal || procesoReal.exitCode !== null) return;

  const salida = new Promise((resolver) => procesoReal.once('exit', resolver));
  procesoReal.kill('SIGTERM');
  await Promise.race([salida, new Promise((resolver) => setTimeout(resolver, 5_000))]);
}

before(async () => {
  if (!disponible) return;
  await prepararSuite();
  await arrancarAppConfigReal();
});

beforeEach(async () => {
  if (disponible) await limpiar();
});

after(async () => {
  await detenerAppConfigReal();
  await cerrarBase();
  await poolApp.end();
});

test('helmet agrega CSP y cabeceras defensivas y oculta X-Powered-By', { skip }, async () => {
  const respuesta = await crearCliente(app).get('/api/health');

  assert.equal(respuesta.status, 200);

  const csp = respuesta.headers['content-security-policy'];
  assert.ok(csp, 'falta Content-Security-Policy');
  assert.ok(csp.includes("default-src 'self'"), `CSP inesperada: ${csp}`);
  assert.equal(respuesta.headers['x-content-type-options'], 'nosniff');
  assert.equal(respuesta.headers['x-powered-by'], undefined);
  assert.equal(respuesta.headers['referrer-policy'], 'strict-origin-when-cross-origin');
});

test('rutas de administración: 401 sin sesión, 403 para lector y 200 para admin', { skip }, async () => {
  const emailLector = emailUnico('lector');
  const emailAdmin = emailUnico('admin');
  await crearUsuario({ email: emailLector, role: 'user' });
  await crearUsuario({ email: emailAdmin, role: 'admin' });

  const sinSesion = await crearCliente(app).get('/api/users');
  assert.equal(sinSesion.status, 401);

  const clienteLector = crearCliente(app);
  assert.equal((await clienteLector.iniciarSesion(emailLector, passwordPorDefecto)).status, 200);
  const comoLector = await clienteLector.get('/api/users');
  assert.equal(comoLector.status, 403);
  assert.equal(comoLector.body.error, 'Acceso solo para administradores');

  const clienteAdmin = crearCliente(app);
  assert.equal((await clienteAdmin.iniciarSesion(emailAdmin, passwordPorDefecto)).status, 200);
  const comoAdmin = await clienteAdmin.get('/api/users');
  assert.equal(comoAdmin.status, 200);
  assert.ok(Array.isArray(comoAdmin.body.data));
  assert.equal(comoAdmin.body.meta.total, 2);
  assert.ok(comoAdmin.body.data.every((usuario) => usuario.password === undefined));
});

test('POST sin token CSRF responde 403 con la configuración real', { skip }, async () => {
  assert.ok(baseUrl, 'la app con configuración real debe estar levantada');

  const cliente = crearCliente(baseUrl);
  const respuesta = await cliente.post(
    '/api/auth/register',
    {
      name: 'Sin Token',
      email: emailUnico('sin-csrf'),
      password: passwordPorDefecto,
    },
    { csrf: false }
  );

  assert.equal(respuesta.status, 403);
  assert.equal(respuesta.body.error, 'Token CSRF inválido o ausente');
  assert.ok(respuesta.body.requestId, 'el error debe incluir requestId');
});

test('las escrituras de wishlist sin token CSRF responden 403', { skip }, async () => {
  assert.ok(baseUrl, 'la app con configuración real debe estar levantada');

  const cliente = crearCliente(baseUrl);
  const peticiones = [
    ['POST', () => cliente.post('/api/wishlist', { title: 'Dune' }, { csrf: false })],
    ['PUT', () => cliente.put('/api/wishlist/1', { title: 'Dune' }, { csrf: false })],
    ['DELETE', () => cliente.delete('/api/wishlist/1', { csrf: false })],
  ];

  for (const [metodo, peticion] of peticiones) {
    const respuesta = await peticion();
    assert.equal(respuesta.status, 403, `${metodo} /api/wishlist debe exigir token CSRF`);
    assert.equal(respuesta.body.error, 'Token CSRF inválido o ausente');
    assert.ok(respuesta.body.requestId, `${metodo} debe incluir requestId en el 403`);
  }
});

test('POST con token CSRF responde 2xx y mantiene la sesión', { skip }, async () => {
  assert.ok(baseUrl, 'la app con configuración real debe estar levantada');

  const email = emailUnico('con-csrf');
  const cliente = crearCliente(baseUrl);

  const registro = await cliente.registrar({
    name: 'Con Token',
    email,
    password: passwordPorDefecto,
  });

  assert.ok(
    registro.status >= 200 && registro.status < 300,
    `se esperaba 2xx, llegó ${registro.status}: ${JSON.stringify(registro.body)}`
  );
  assert.equal(registro.body.user.email, email);

  const me = await cliente.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.email, email);
});

test('una sesión anónima heredada con csrfToken viejo no bloquea el login', { skip }, async () => {
  assert.ok(baseUrl, 'la app con configuración real debe estar levantada');

  // Creamos una sesión real para obtener un `lm.sid` firmado y después la
  // degradamos por SQL al estado que dejaba la versión anterior: sin `user`
  // pero con el `csrfToken` atado a la sesión autenticada.
  const email = emailUnico('csrf-heredado');
  await crearUsuario({ email });
  const cliente = crearCliente(baseUrl);
  const login = await cliente.iniciarSesion(email, passwordPorDefecto);
  assert.equal(login.status, 200);

  const cookieSesion = (login.headers['set-cookie'] || []).find((cookie) => cookie.startsWith('lm.sid='));
  assert.ok(cookieSesion, 'el login debe entregar lm.sid');
  const soloSesion = cookieSesion.split(';')[0];

  // El binding real solo se escribe para sesiones autenticadas.
  await cliente.obtenerTokenCsrf({ forzar: true });

  const { rows } = await consulta(
    `UPDATE "session" SET sess = (sess::jsonb - 'user')::json
     WHERE sess->'user'->>'email' = $1
     RETURNING sid`,
    [email]
  );
  assert.equal(rows.length, 1, 'la sesión autenticada debe existir en la tabla');

  // El navegador conserva lm.sid pero perdió lm.csrf: pide un token nuevo.
  const emision = await request(baseUrl).get('/api/csrf-token').set('Cookie', soloSesion);
  assert.equal(emision.status, 200);
  assert.equal(typeof emision.body.csrfToken, 'string');
  const cookieCsrf = (emision.headers['set-cookie'] || []).find((cookie) => cookie.startsWith('lm.csrf='));
  assert.ok(cookieCsrf, 'el emisor debe entregar lm.csrf');
  const soloCsrf = cookieCsrf.split(';')[0];

  // El guard ya no debe comparar contra el token heredado: el login llega a
  // la ruta y autentica en vez de cortar con un 403 de CSRF. Se usa la
  // contraseña correcta para no consumir el cupo del limitador de fallos.
  const intento = await request(baseUrl)
    .post('/api/auth/login')
    .set('Cookie', `${soloSesion}; ${soloCsrf}`)
    .set('x-csrf-token', emision.body.csrfToken)
    .send({ email, password: passwordPorDefecto });

  assert.notEqual(intento.status, 403, 'el token heredado no debe bloquear el login');
  assert.equal(intento.status, 200);
});

test('sexto intento de login fallido responde 429 con la configuración real', { skip }, async () => {
  assert.ok(baseUrl, 'la app con configuración real debe estar levantada');

  const cliente = crearCliente(baseUrl);
  const email = emailUnico('intentos');
  const estados = [];
  let ultimaRespuesta = null;

  for (let intento = 1; intento <= 6; intento += 1) {
    ultimaRespuesta = await cliente.iniciarSesion(email, passwordPorDefecto);
    estados.push(ultimaRespuesta.status);
  }

  assert.deepEqual(estados.slice(0, 5), [401, 401, 401, 401, 401]);
  assert.equal(estados[5], 429);
  assert.match(ultimaRespuesta.body.error, /Demasiados intentos de inicio de sesión/);
});
