// ============================================================
// test/unit/middleware.test.js
// Pruebas de requireAuth/requireAdmin, del validador zod y del
// manejador central de errores de app.js.
// ============================================================
'use strict';

// config/env.js exige SESSION_SECRET al importarse.
process.env.SESSION_SECRET = 'secreto-de-pruebas-unitarias-con-mas-de-32-caracteres';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { requireAuth, requireAdmin } = require('../../middleware/auth');
const { emitirTokenCsrf } = require('../../middleware/csrf');
const { validate, validateBody, validateQuery, validateParams } = require('../../middleware/validate');
const { sinCupoGlobal, skipDeLimitador } = require('../../middleware/rateLimit');
const { libroCrear, perfilActualizar, consultaListado, idParams } = require('../../schemas');
const { crearFakePool } = require('../helpers/fakePool');
const db = require('../../config/db');
const app = require('../../app');

let pool;

beforeEach(() => {
  pool = crearFakePool();
  db.setPoolForTests(pool);
});

afterEach(() => {
  db.resetPoolForTests();
});

// ------------------------------------------------------------
// Utilidades
// ------------------------------------------------------------
function crearRes() {
  const res = {
    statusCode: null,
    cuerpo: null,
    headersSent: false,
    headers: {},
    cookies: [],
    set(nombre, valor) {
      res.headers[nombre] = valor;
      return res;
    },
    cookie(nombre, valor, opciones) {
      res.cookies.push({ nombre, valor, opciones });
      return res;
    },
    status(codigo) {
      res.statusCode = codigo;
      return res;
    },
    json(cuerpo) {
      res.cuerpo = cuerpo;
      return res;
    },
  };
  return res;
}

function crearLogEspia() {
  const entradas = [];
  return {
    entradas,
    error(objeto, mensaje) {
      entradas.push({ nivel: 'error', objeto, mensaje });
    },
    warn(objeto, mensaje) {
      entradas.push({ nivel: 'warn', objeto, mensaje });
    },
  };
}

function obtenerManejadorDeErrores() {
  const capas = app._router.stack.filter(
    (capa) => typeof capa.handle === 'function' && capa.handle.length === 4
  );
  assert.ok(capas.length > 0, 'No se encontró el manejador central de errores');
  return capas[capas.length - 1].handle;
}

function ejecutarManejadorDeErrores(error, { id = 'req-1' } = {}) {
  const manejador = obtenerManejadorDeErrores();
  const res = crearRes();
  const log = crearLogEspia();
  const req = {
    id,
    log,
    method: 'GET',
    originalUrl: '/api/books',
  };
  let siguiente = null;

  manejador(error, req, res, (err) => {
    siguiente = err;
  });

  return { res, log, siguiente };
}

// ------------------------------------------------------------
// Autenticación
// ------------------------------------------------------------
test('requireAuth responde 401 cuando no hay sesión', async () => {
  const res = crearRes();
  let siguiente = false;

  await requireAuth({ session: {} }, res, () => {
    siguiente = true;
  });

  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.cuerpo, { error: 'Debes iniciar sesión para acceder' });
  assert.equal(siguiente, false);
  assert.equal(pool.llamadas.length, 0, 'sin usuario en sesión no consulta la base');
});

test('requireAuth refresca nombre, correo, rol, avatar y alta desde PostgreSQL', async () => {
  pool.setNextResult([
    {
      id: 1,
      name: 'Ana Actualizada',
      email: 'ana@example.com',
      role: 'admin',
      avatar_url: 'https://example.com/ana.png',
      created_at: '2026-01-01T00:00:00.000Z',
    },
  ]);
  const res = crearRes();
  const req = {
    session: {
      user: { id: 1, name: 'Nombre viejo', email: 'viejo@example.com', role: 'user' },
    },
  };
  let llamado = 0;

  await requireAuth(req, res, () => {
    llamado += 1;
  });

  assert.equal(llamado, 1);
  assert.equal(res.statusCode, null);
  assert.deepEqual(req.session.user, {
    id: 1,
    name: 'Ana Actualizada',
    email: 'ana@example.com',
    role: 'admin',
    avatar_url: 'https://example.com/ana.png',
    created_at: '2026-01-01T00:00:00.000Z',
  });
  assert.match(
    pool.llamadas[0].sql,
    /SELECT id, name, email, role, avatar_url, created_at FROM users WHERE id = \$1/
  );
  assert.deepEqual(pool.llamadas[0].params, [1]);
});

test('requireAuth destruye la sesión y responde 401 si el usuario fue eliminado', async () => {
  const res = crearRes();
  let destruida = false;
  let siguiente = false;
  const req = {
    session: {
      user: { id: 2, role: 'user' },
      destroy(callback) {
        destruida = true;
        callback(null);
      },
    },
  };

  await requireAuth(req, res, () => {
    siguiente = true;
  });

  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.cuerpo, { error: 'Debes iniciar sesión para acceder' });
  assert.equal(destruida, true);
  assert.equal(siguiente, false);
});

test('requireAuth deriva a next() los errores del pool', async () => {
  pool.setQueryHandler(async () => {
    throw new Error('conexión perdida');
  });
  const res = crearRes();
  const error = await new Promise((resolve) => {
    requireAuth({ session: { user: { id: 1 } } }, res, resolve);
  });

  assert.equal(error.message, 'conexión perdida');
  assert.equal(res.statusCode, null);
});

test('requireAdmin responde 401 sin sesión y 403 a quien fue degradado', async () => {
  const sinSesion = crearRes();
  let siguienteSinSesion = false;
  await requireAdmin({ session: {} }, sinSesion, () => {
    siguienteSinSesion = true;
  });

  assert.equal(sinSesion.statusCode, 401);
  assert.deepEqual(sinSesion.cuerpo, { error: 'Debes iniciar sesión' });
  assert.equal(siguienteSinSesion, false);

  pool.setNextResult([{ id: 1, name: 'Ana', email: 'ana@example.com', role: 'user' }]);
  const lector = crearRes();
  const req = { session: { user: { id: 1, role: 'admin' } } };
  let siguienteLector = false;

  await requireAdmin(req, lector, () => {
    siguienteLector = true;
  });

  assert.equal(lector.statusCode, 403);
  assert.deepEqual(lector.cuerpo, { error: 'Acceso solo para administradores' });
  assert.equal(siguienteLector, false);
  assert.equal(req.session.user.role, 'user', 'la sesión refleja el rol actual');
});

test('requireAdmin deja pasar a un administrador vigente', async () => {
  pool.setNextResult([{ id: 1, name: 'Ana', email: 'ana@example.com', role: 'admin' }]);
  let llamado = 0;

  await requireAdmin({ session: { user: { id: 1, role: 'admin' } } }, crearRes(), () => {
    llamado += 1;
  });

  assert.equal(llamado, 1);
});

// ------------------------------------------------------------
// validate: body, query y params
// ------------------------------------------------------------
test('validate con body inválido responde 400 con detalles en español', () => {
  const res = crearRes();
  let siguiente = false;
  const req = { body: { title: '   ', author: 'Frank Herbert' }, id: 'req-abc' };

  validateBody(libroCrear)(req, res, () => {
    siguiente = true;
  });

  assert.equal(res.statusCode, 400);
  assert.equal(res.cuerpo.error, 'Datos inválidos');
  assert.equal(res.cuerpo.requestId, 'req-abc');
  assert.ok(Array.isArray(res.cuerpo.detalles));
  assert.ok(
    res.cuerpo.detalles.some(
      (detalle) => detalle.campo === 'title' && detalle.mensaje === 'El título es obligatorio'
    )
  );
  assert.ok(
    res.cuerpo.detalles.every(
      (detalle) => typeof detalle.campo === 'string' && typeof detalle.mensaje === 'string'
    )
  );
  assert.equal(siguiente, false);
});

test('validate con body válido reemplaza req.body por el dato parseado', () => {
  const res = crearRes();
  let siguiente = 0;
  const req = {
    body: { title: '  Dune  ', author: ' Frank Herbert ', rating: '5' },
  };

  validateBody(libroCrear)(req, res, () => {
    siguiente += 1;
  });

  assert.equal(siguiente, 1);
  assert.equal(req.body.title, 'Dune');
  assert.equal(req.body.author, 'Frank Herbert');
  assert.equal(req.body.rating, 5);
  assert.equal(req.body.genre, 'General');
  assert.equal(req.body.status, 'por_leer');
});

test('validate con query inválida responde 400 con el campo y el mensaje', () => {
  const res = crearRes();
  let siguiente = false;
  const req = { query: { sort: 'title; DROP TABLE books' } };

  validateQuery(consultaListado)(req, res, () => {
    siguiente = true;
  });

  assert.equal(res.statusCode, 400);
  assert.ok(
    res.cuerpo.detalles.some(
      (detalle) =>
        detalle.campo === 'sort' &&
        detalle.mensaje === 'sort debe ser uno de: updated_at, title, author, rating'
    )
  );
  assert.equal(siguiente, false);
});

test('validate con query válida coerciona números y reemplaza un getter', () => {
  const res = crearRes();
  let siguiente = 0;
  const prototipo = {
    get query() {
      return { page: '2', limit: '10', sort: 'title', order: 'asc' };
    },
  };
  const req = Object.create(prototipo);
  req.body = {};

  validateQuery(consultaListado)(req, res, () => {
    siguiente += 1;
  });

  assert.equal(siguiente, 1);
  assert.equal(req.query.page, 2);
  assert.equal(req.query.limit, 10);
  assert.equal(req.query.sort, 'title');
  assert.equal(req.query.order, 'asc');
  assert.equal(Object.hasOwn(req, 'query'), true);
});

test('validate con params inválidos responde 400 y con válidos los coerciona', () => {
  const resInvalido = crearRes();
  let siguienteInvalido = false;
  validateParams(idParams)({ params: { id: 'abc' } }, resInvalido, () => {
    siguienteInvalido = true;
  });

  assert.equal(resInvalido.statusCode, 400);
  assert.ok(
    resInvalido.cuerpo.detalles.some(
      (detalle) => detalle.campo === 'id' && detalle.mensaje === 'El id debe ser numérico'
    )
  );
  assert.equal(siguienteInvalido, false);

  const reqValido = { params: { id: '7' } };
  let siguienteValido = 0;
  validateParams(idParams)(reqValido, crearRes(), () => {
    siguienteValido += 1;
  });

  assert.equal(siguienteValido, 1);
  assert.equal(reqValido.params.id, 7);
});

test('validate informa el campo «cuerpo» cuando el issue no tiene path', () => {
  const res = crearRes();
  validateBody(perfilActualizar)({ body: {}, id: 'req-2' }, res, () => {});

  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.cuerpo.detalles, [
    { campo: 'cuerpo', mensaje: 'Enviá al menos un campo para actualizar' },
  ]);
});

test('validate deriva a next() los errores que no son de zod', () => {
  const res = crearRes();
  const esquemaRoto = {
    parse() {
      throw new Error('explosión inesperada');
    },
  };
  let recibido = null;

  validate({ body: esquemaRoto })({ body: {} }, res, (error) => {
    recibido = error;
  });

  assert.equal(recibido.message, 'explosión inesperada');
  assert.equal(res.statusCode, null);
});

// ------------------------------------------------------------
// Límite global: páginas, estáticos y portadas no consumen cupo
// ------------------------------------------------------------
// El caso de `originalUrl` distinto de `path` comprueba que el predicado usa
// `req.path` y no la URL con query: `/api/books?x=.html` no debe eximirse.
const CASOS_SIN_CUPO = [
  ['GET', '/', '/', true],
  ['GET', '/catalogo.html', '/catalogo.html?page=2', true],
  ['GET', '/css/styles.css', '/css/styles.css?x=1', true],
  ['GET', '/js/app.js', '/js/app.js', true],
  ['GET', '/assets/logo.svg', '/assets/logo.svg', true],
  ['GET', '/api/books/7/cover', '/api/books/7/cover', true],
  ['GET', '/api/books', '/api/books?x=.html', false],
  ['GET', '/api/books/7', '/api/books/7', false],
  ['POST', '/css/x.css', '/css/x.css', false],
  ['POST', '/api/books/7/cover', '/api/books/7/cover', false],
];

function reqLimitador(method, path, originalUrl = path) {
  return { method, path, originalUrl };
}

test('sinCupoGlobal exime páginas, estáticos y portadas solo en GET', () => {
  for (const [metodo, ruta, urlOriginal, esperado] of CASOS_SIN_CUPO) {
    assert.equal(
      sinCupoGlobal(reqLimitador(metodo, ruta, urlOriginal)),
      esperado,
      `${metodo} ${urlOriginal}`
    );
  }
});

test('skipDeLimitador compone entorno, método y predicado en OR', () => {
  const conLimites = skipDeLimitador({
    skipAdicional: sinCupoGlobal,
    esEntornoDePruebas: false,
  });
  for (const [metodo, ruta, urlOriginal, esperado] of CASOS_SIN_CUPO) {
    assert.equal(
      conLimites(reqLimitador(metodo, ruta, urlOriginal)),
      esperado,
      `${metodo} ${urlOriginal}`
    );
  }

  const enPruebas = skipDeLimitador({ esEntornoDePruebas: true });
  assert.equal(enPruebas(reqLimitador('POST', '/api/books')), true);
  assert.equal(enPruebas(reqLimitador('GET', '/api/books')), true);

  const soloPost = skipDeLimitador({ metodos: ['POST'], esEntornoDePruebas: false });
  assert.equal(soloPost(reqLimitador('GET', '/api/books')), true);
  assert.equal(soloPost(reqLimitador('PUT', '/api/books/1')), true);
  assert.equal(soloPost(reqLimitador('POST', '/api/books')), false);
});

// ------------------------------------------------------------
// Manejador central de errores
// ------------------------------------------------------------
test('el manejador de errores responde 500 sin stack en desarrollo', () => {
  const error = new Error('fallo interno con /ruta/privada.js:10');
  const { res, log, siguiente } = ejecutarManejadorDeErrores(error);

  assert.equal(siguiente, null);
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.cuerpo, {
    error: 'fallo interno con /ruta/privada.js:10',
    requestId: 'req-1',
  });
  assert.equal('stack' in res.cuerpo, false);
  assert.equal(log.entradas.length, 1);
  assert.equal(log.entradas[0].nivel, 'error');
});

test('el manejador de errores conserva el mensaje de un 4xx y no filtra el stack', () => {
  const error = Object.assign(new Error('Solicitud inválida'), {
    status: 400,
    code: 'VALIDACION',
  });
  const { res, log } = ejecutarManejadorDeErrores(error);

  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.cuerpo, {
    error: 'Solicitud inválida',
    requestId: 'req-1',
  });
  assert.equal('stack' in res.cuerpo, false);
  assert.equal(log.entradas[0].nivel, 'warn');
});

test('el manejador de errores traduce un cuerpo JSON inválido', () => {
  const error = Object.assign(new Error('Unexpected token'), {
    type: 'entity.parse.failed',
    status: 400,
  });
  const { res } = ejecutarManejadorDeErrores(error);

  assert.equal(res.statusCode, 400);
  assert.equal(res.cuerpo.error, 'El cuerpo de la solicitud no es JSON válido');
});

test('el manejador de errores delega si la respuesta ya se envió', () => {
  const manejador = obtenerManejadorDeErrores();
  const error = new Error('tarde');
  const res = crearRes();
  res.headersSent = true;
  let recibido = null;

  manejador(error, { log: crearLogEspia() }, res, (err) => {
    recibido = err;
  });

  assert.equal(recibido, error);
  assert.equal(res.statusCode, null);
});

test('en producción un 500 no filtra stack ni mensaje interno', () => {
  const rutaApp = path.resolve(__dirname, '..', '..', 'app.js');
  const codigo = `
    const app = require(${JSON.stringify(rutaApp)});
    const capas = app._router.stack.filter(
      (capa) => typeof capa.handle === 'function' && capa.handle.length === 4,
    );
    if (capas.length === 0) {
      process.stderr.write('sin manejador de errores');
      process.exit(2);
    }
    let respuesta = null;
    const res = {
      headersSent: false,
      status(codigoHttp) { this.statusCode = codigoHttp; return this; },
      json(cuerpo) { respuesta = cuerpo; return this; },
    };
    const req = {
      id: 'req-prod-1',
      log: { error() {}, warn() {} },
      method: 'GET',
      originalUrl: '/api/books',
    };
    capas[capas.length - 1].handle(
      new Error('secreto interno en /srv/libreria/app.js:99'),
      req,
      res,
      () => {},
    );
    process.stdout.write(JSON.stringify({ status: res.statusCode, cuerpo: respuesta }));
  `;

  const entorno = {
    ...process.env,
    NODE_ENV: 'production',
    SESSION_SECRET: 'x'.repeat(48),
    LOG_LEVEL: 'silent',
  };
  delete entorno.NODE_TEST_CONTEXT;
  delete entorno.NODE_V8_COVERAGE;
  for (const clave of [
    'DATABASE_URL',
    'DB_HOST',
    'DB_PORT',
    'DB_USER',
    'DB_PASSWORD',
    'DB_NAME',
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'TRUST_PROXY',
  ]) {
    delete entorno[clave];
  }

  const hijo = spawnSync(process.execPath, ['-e', codigo], {
    cwd: path.resolve(__dirname, '..', '..'),
    env: entorno,
    encoding: 'utf8',
  });

  assert.equal(hijo.status, 0, `El proceso hijo falló. stderr: ${hijo.stderr}`);

  const { status, cuerpo } = JSON.parse(hijo.stdout);

  assert.equal(status, 500);
  assert.deepEqual(cuerpo, {
    error: 'Error interno del servidor',
    requestId: 'req-prod-1',
  });
  assert.ok(!JSON.stringify(cuerpo).includes('secreto interno'));
  assert.ok(!JSON.stringify(cuerpo).includes('/srv/'));
  assert.equal('stack' in cuerpo, false);
});

// ------------------------------------------------------------
// CSRF: emisión del token y binding a la sesión
// ------------------------------------------------------------
test('el token CSRF anónimo no se persiste en la sesión', () => {
  for (const req of [{ cookies: {}, session: {} }, { cookies: {} }]) {
    const res = crearRes();
    emitirTokenCsrf(req, res);

    assert.equal(typeof res.cuerpo.csrfToken, 'string');
    assert.ok(res.cuerpo.csrfToken.length > 0);
    assert.ok(!req.session || req.session.csrfToken === undefined);
    assert.equal(res.headers['Cache-Control'], 'no-store');

    const cookie = res.cookies.find(({ nombre }) => nombre === 'lm.csrf');
    assert.ok(cookie, 'debe emitir la cookie lm.csrf');
    assert.equal(typeof cookie.valor, 'string');
    assert.ok(cookie.valor.length > 0);
    assert.equal(cookie.opciones.httpOnly, true);
  }
});

test('emitir el token limpia el csrfToken heredado de una sesión anónima', () => {
  const req = { cookies: {}, session: { csrfToken: 'viejo' } };
  const res = crearRes();
  emitirTokenCsrf(req, res);

  assert.equal(typeof res.cuerpo.csrfToken, 'string');
  assert.equal(req.session.csrfToken, undefined);
  assert.equal('csrfToken' in req.session, false);
});

test('el token CSRF queda atado a una sesión autenticada', () => {
  const req = { cookies: {}, session: { user: { id: 1 } } };
  const res = crearRes();
  emitirTokenCsrf(req, res);

  assert.equal(typeof res.cuerpo.csrfToken, 'string');
  assert.equal(req.session.csrfToken, res.cuerpo.csrfToken);
});

test('el guard CSRF rechaza un token de otra sesión', () => {
  const hijo = spawnSync(
    process.execPath,
    [
      '-e',
      `
        const { csrfProtection } = require('./middleware/csrf');
        const req = {
          method: 'POST',
          path: '/api/books',
          session: { user: { id: 1 }, csrfToken: 'propio' },
          headers: { 'x-csrf-token': 'ajeno' },
        };
        let salida;
        csrfProtection(req, {}, (error) => {
          salida = { status: error.status, code: error.code };
        });
        process.stdout.write(JSON.stringify(salida));
      `,
    ],
    {
      cwd: path.resolve(__dirname, '..', '..'),
      env: { ...process.env, NODE_ENV: 'development', NODE_TEST_CONTEXT: '' },
      encoding: 'utf8',
    }
  );

  assert.equal(hijo.status, 0, hijo.stderr);
  assert.deepEqual(JSON.parse(hijo.stdout), { status: 403, code: 'EBADCSRFTOKEN' });
});
