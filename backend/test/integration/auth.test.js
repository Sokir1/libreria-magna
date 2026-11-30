// ============================================================
// test/integration/auth.test.js
// Registro, login, sesión, logout y perfil contra PostgreSQL real.
//
// Cada test limpia la base en beforeEach y usa emails únicos.
// Si TEST_DATABASE_URL no está definida, toda la suite se salta.
// ============================================================
process.env.NODE_ENV = 'test';

const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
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
const app = require('../../app');
const poolApp = require('../../config/db');
const { crearCliente } = require('../support/cliente');

const skip = motivoSkip;

before(async () => {
  if (disponible) await prepararSuite();
});

beforeEach(async () => {
  if (disponible) await limpiar();
});

after(async () => {
  await cerrarBase();
  await poolApp.end();
});

test('registro válido responde 201 y deja la sesión iniciada', { skip }, async () => {
  const email = emailUnico('registro');
  const cliente = crearCliente(app);

  const respuesta = await cliente.registrar({
    name: 'Ana Lectora',
    email: email.toUpperCase(),
    password: passwordPorDefecto,
    confirmPassword: passwordPorDefecto,
  });

  assert.equal(respuesta.status, 201);
  assert.equal(respuesta.body.error, undefined);
  assert.equal(respuesta.body.user.email, email, 'el email se normaliza a minúsculas');
  assert.equal(respuesta.body.user.name, 'Ana Lectora');
  assert.equal(respuesta.body.user.role, 'user');
  assert.equal(respuesta.body.user.password, undefined, 'nunca se devuelve el hash');

  const cookies = respuesta.headers['set-cookie'] || [];
  assert.ok(
    cookies.some((cookie) => cookie.startsWith('lm.sid=')),
    'el registro debe crear la cookie de sesión lm.sid'
  );

  const me = await cliente.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.email, email);
});

test('registro con email duplicado responde 409', { skip }, async () => {
  const email = emailUnico('duplicado');
  const datos = { name: 'Primera Cuenta', email, password: passwordPorDefecto };

  const primero = await crearCliente(app).registrar(datos);
  assert.equal(primero.status, 201);

  // Con mayúsculas distintas debe chocar igual gracias a la normalización.
  const segundo = await crearCliente(app).registrar({ ...datos, email: email.toUpperCase() });
  assert.equal(segundo.status, 409);
  assert.equal(segundo.body.error, 'Ese correo ya está registrado');
});

test('registro con contraseña débil responde 400 con detalles', { skip }, async () => {
  const respuesta = await crearCliente(app).registrar({
    name: 'Ana Lectora',
    email: emailUnico('debil'),
    password: 'corta',
  });

  assert.equal(respuesta.status, 400);
  assert.equal(respuesta.body.error, 'Datos inválidos');
  assert.ok(Array.isArray(respuesta.body.detalles));
  assert.ok(respuesta.body.detalles.length > 0);
  assert.ok(respuesta.body.detalles.every((detalle) => detalle.campo && detalle.mensaje));

  const campos = respuesta.body.detalles.map((detalle) => detalle.campo);
  assert.ok(campos.includes('password'), `detalles: ${JSON.stringify(campos)}`);
});

test('login correcto inicia sesión y /me devuelve el usuario', { skip }, async () => {
  const email = emailUnico('login');
  const usuario = await crearUsuario({ email, name: 'Lectora de prueba' });
  const cliente = crearCliente(app);

  const respuesta = await cliente.iniciarSesion(email.toUpperCase(), passwordPorDefecto);

  assert.equal(respuesta.status, 200);
  assert.equal(respuesta.body.message, 'Sesión iniciada');
  assert.equal(respuesta.body.user.id, usuario.id);
  assert.equal(respuesta.body.user.email, email);
  assert.equal(respuesta.body.user.password, undefined);

  const me = await cliente.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.id, usuario.id);
  assert.equal(me.body.user.role, 'user');
});

test('login incorrecto responde 401 sin distinguir el motivo', { skip }, async () => {
  const email = emailUnico('clave-mala');
  await crearUsuario({ email });
  const cliente = crearCliente(app);

  const claveIncorrecta = await cliente.iniciarSesion(email, 'OtraClave123');
  assert.equal(claveIncorrecta.status, 401);
  assert.equal(claveIncorrecta.body.error, 'Correo o contraseña incorrectos');

  const correoInexistente = await crearCliente(app).iniciarSesion(emailUnico('fantasma'), passwordPorDefecto);
  assert.equal(correoInexistente.status, 401);
  assert.equal(correoInexistente.body.error, 'Correo o contraseña incorrectos');
});

test('/api/auth/me sin sesión responde 401', { skip }, async () => {
  const respuesta = await crearCliente(app).get('/api/auth/me');

  assert.equal(respuesta.status, 401);
  assert.equal(respuesta.body.error, 'No hay sesión activa');
});

test('logout invalida la sesión', { skip }, async () => {
  const email = emailUnico('logout');
  await crearUsuario({ email });
  const cliente = crearCliente(app);

  assert.equal((await cliente.iniciarSesion(email, passwordPorDefecto)).status, 200);
  assert.equal((await cliente.get('/api/auth/me')).status, 200);

  const logout = await cliente.cerrarSesion();
  assert.equal(logout.status, 200);
  assert.equal(logout.body.message, 'Sesión cerrada');

  // TODO(bug): authController.js:66 limpia la cookie 'connect.sid', pero la
  // sesión usa 'lm.sid'. La sesión se destruye en el servidor (este assert
  // pasa), aunque el navegador conserva una cookie obsoleta hasta el próximo
  // login. No se corrige aquí porque el controlador es de otra tarea.
  const despues = await cliente.get('/api/auth/me');
  assert.equal(despues.status, 401);
});

test('perfil rechaza campos inválidos con 400 y detalles', { skip }, async () => {
  const email = emailUnico('perfil-invalido');
  await crearUsuario({ email });
  const cliente = crearCliente(app);
  assert.equal((await cliente.iniciarSesion(email, passwordPorDefecto)).status, 200);

  const nombreCorto = await cliente.put('/api/auth/profile', { name: 'A' });
  assert.equal(nombreCorto.status, 400);
  assert.equal(nombreCorto.body.error, 'Datos inválidos');
  assert.ok(nombreCorto.body.detalles.some((detalle) => detalle.campo === 'name'));

  const avatarInvalido = await cliente.put('/api/auth/profile', {
    avatar_url: 'javascript:alert(1)',
  });
  assert.equal(avatarInvalido.status, 400);
  assert.ok(avatarInvalido.body.detalles.some((detalle) => detalle.campo === 'avatar_url'));

  const cuerpoVacio = await cliente.put('/api/auth/profile', {});
  assert.equal(cuerpoVacio.status, 400);
  assert.ok(cuerpoVacio.body.detalles.some((detalle) => detalle.campo === 'cuerpo'));
});

test('perfil actualiza nombre y avatar del usuario autenticado', { skip }, async () => {
  const email = emailUnico('perfil-valido');
  const usuario = await crearUsuario({ email });
  const cliente = crearCliente(app);
  assert.equal((await cliente.iniciarSesion(email, passwordPorDefecto)).status, 200);

  const respuesta = await cliente.put('/api/auth/profile', {
    name: 'Ana Actualizada',
    avatar_url: 'https://example.com/avatar.png',
  });

  assert.equal(respuesta.status, 200);
  assert.equal(respuesta.body.message, 'Perfil actualizado');
  assert.equal(respuesta.body.user.name, 'Ana Actualizada');
  assert.equal(respuesta.body.user.avatar_url, 'https://example.com/avatar.png');
  assert.equal(respuesta.body.user.password, undefined);

  const me = await cliente.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.name, 'Ana Actualizada');

  const { rows } = await consulta('SELECT name, avatar_url FROM users WHERE id = $1', [usuario.id]);
  assert.equal(rows[0].name, 'Ana Actualizada');
  assert.equal(rows[0].avatar_url, 'https://example.com/avatar.png');
});

test('el perfil devuelve created_at para «Miembro desde»', { skip }, async () => {
  const email = emailUnico('miembro-desde');
  const usuario = await crearUsuario({ email });
  const cliente = crearCliente(app);
  assert.equal((await cliente.iniciarSesion(email, passwordPorDefecto)).status, 200);

  const me = await cliente.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.ok(me.body.user.created_at, '/auth/me debe incluir created_at');
  assert.equal(new Date(me.body.user.created_at).getTime(), new Date(usuario.created_at).getTime());
});

test(
  'cambio de contraseña: exige la actual, valida la nueva y no afecta a otras cuentas',
  { skip },
  async () => {
    const emailA = emailUnico('clave-a');
    const emailB = emailUnico('clave-b');
    await crearUsuario({ email: emailA });
    await crearUsuario({ email: emailB });

    const clienteA = crearCliente(app);
    assert.equal((await clienteA.iniciarSesion(emailA, passwordPorDefecto)).status, 200);

    const incorrecta = await clienteA.put('/api/auth/password', {
      currentPassword: 'NoEsLaActual1',
      newPassword: 'ClaveNueva123',
    });
    assert.equal(incorrecta.status, 400);
    assert.equal(incorrecta.body.error, 'La contraseña actual no es correcta');

    const invalida = await clienteA.put('/api/auth/password', {
      currentPassword: passwordPorDefecto,
      newPassword: 'corta',
    });
    assert.equal(invalida.status, 400);
    assert.equal(invalida.body.error, 'Datos inválidos');
    assert.ok(invalida.body.detalles.some((detalle) => detalle.campo === 'newPassword'));

    const cambio = await clienteA.put('/api/auth/password', {
      currentPassword: passwordPorDefecto,
      newPassword: 'ClaveNueva123',
      confirmPassword: 'ClaveNueva123',
    });
    assert.equal(cambio.status, 200);
    assert.equal(cambio.body.message, 'Contraseña actualizada');
    assert.equal(cambio.body.user.password, undefined, 'nunca devuelve el hash');

    // La sesión se regeneró, pero el agente conserva la cookie nueva.
    const me = await clienteA.get('/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.user.email, emailA);

    assert.equal((await crearCliente(app).iniciarSesion(emailA, passwordPorDefecto)).status, 401);
    assert.equal((await crearCliente(app).iniciarSesion(emailA, 'ClaveNueva123')).status, 200);

    // La contraseña de otra cuenta no cambió.
    assert.equal((await crearCliente(app).iniciarSesion(emailB, passwordPorDefecto)).status, 200);
  }
);
