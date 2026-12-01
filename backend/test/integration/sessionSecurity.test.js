// ============================================================
// test/integration/sessionSecurity.test.js
// Endurecimiento de sesión contra PostgreSQL real:
//   - regeneración del id al autenticar;
//   - rol y existencia comprobados en cada petición protegida;
//   - anchos de users.name/email alineados con zod;
//   - eventos de audit_logs.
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
const authService = require('../../services/authService');
const { crearCliente } = require('../support/cliente');

const skip = motivoSkip;

function cookieDeSesion(respuesta) {
  const cookies = respuesta.headers['set-cookie'] || [];
  return cookies.find((cookie) => cookie.startsWith('lm.sid=')) || null;
}

function valorCookie(cookie) {
  return cookie ? cookie.split(';')[0] : null;
}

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

test('login regenera el id de sesión antes de autenticar', { skip }, async () => {
  const email = emailUnico('regeneracion');
  await crearUsuario({ email });
  const cliente = crearCliente(app);

  const primerLogin = await cliente.iniciarSesion(email, passwordPorDefecto);
  assert.equal(primerLogin.status, 200);
  const primeraCookie = cookieDeSesion(primerLogin);
  assert.ok(primeraCookie, 'el primer login debe crear lm.sid');

  // El segundo login reutiliza la cookie anterior: si no se regenerara,
  // el id de sesión se mantendría y la fijación sería posible.
  const segundoLogin = await cliente.iniciarSesion(email, passwordPorDefecto);
  assert.equal(segundoLogin.status, 200);
  const segundaCookie = cookieDeSesion(segundoLogin);
  assert.ok(segundaCookie, 'el segundo login debe entregar una cookie nueva');
  assert.notEqual(
    valorCookie(segundaCookie),
    valorCookie(primeraCookie),
    'el id de sesión debe cambiar al autenticar'
  );

  const me = await cliente.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.email, email);
});

test('cambiar la contraseña revoca las demás sesiones del usuario', { skip }, async () => {
  const email = emailUnico('clave-revocada');
  await crearUsuario({ email });

  const clienteA = crearCliente(app);
  const clienteB = crearCliente(app);
  assert.equal((await clienteA.iniciarSesion(email, passwordPorDefecto)).status, 200);
  assert.equal((await clienteB.iniciarSesion(email, passwordPorDefecto)).status, 200);
  assert.equal((await clienteB.get('/api/books')).status, 200);

  const cambio = await clienteA.put('/api/auth/password', {
    currentPassword: passwordPorDefecto,
    newPassword: 'ClaveNueva456',
    confirmPassword: 'ClaveNueva456',
  });
  assert.equal(cambio.status, 200);

  // La sesión de la petición se regeneró y sigue viva.
  const sesionPropia = await clienteA.get('/api/auth/me');
  assert.equal(sesionPropia.status, 200);
  assert.equal(sesionPropia.body.user.email, email);

  // La otra sesión del mismo usuario murió en el acto.
  assert.equal((await clienteB.get('/api/books')).status, 401);

  // En la tabla queda solo la sesión regenerada de esta petición.
  const { rows: sesionesA } = await consulta('SELECT id FROM users WHERE email = $1', [email]);
  const { rows: sesionesPropias } = await consulta(
    `SELECT count(*)::int AS total FROM "session" WHERE sess->'user'->>'id' = $1`,
    [String(sesionesA[0].id)]
  );
  assert.equal(sesionesPropias[0].total, 1);
});

test('un GET /api/csrf-token anónimo no crea filas en session', { skip }, async () => {
  const anonimo = crearCliente(app);
  for (let intento = 0; intento < 10; intento += 1) {
    const token = await anonimo.obtenerTokenCsrf({ forzar: true });
    assert.equal(typeof token, 'string');
  }

  // El double-submit firmado cubre al anónimo: no debe persistirse sesión.
  const { rows } = await consulta('SELECT count(*)::int AS total FROM "session"');
  assert.equal(rows[0].total, 0);
});

test('la revocación no toca sesiones anónimas ni de otros usuarios', { skip }, async () => {
  const emailA = emailUnico('clave-roja');
  const emailB = emailUnico('clave-verde');
  await crearUsuario({ email: emailA });
  const usuarioB = await crearUsuario({ email: emailB });

  const clienteA = crearCliente(app);
  const clienteB = crearCliente(app);
  assert.equal((await clienteA.iniciarSesion(emailA, passwordPorDefecto)).status, 200);
  assert.equal((await clienteB.iniciarSesion(emailB, passwordPorDefecto)).status, 200);

  // Sesión anónima sembrada directo en la base: el GET anónimo a
  // /api/csrf-token ya no crea filas (lo cubre el test anterior).
  await consulta(
    `INSERT INTO "session" (sid, sess, expire)
     VALUES ('anonima-de-prueba', '{}'::json, now() + interval '1 day')`
  );
  const { rows: anonimasAntes } = await consulta(
    `SELECT count(*)::int AS total FROM "session" WHERE sess->'user' IS NULL`
  );
  assert.equal(anonimasAntes[0].total, 1);

  const cambio = await clienteA.put('/api/auth/password', {
    currentPassword: passwordPorDefecto,
    newPassword: 'ClaveNueva456',
  });
  assert.equal(cambio.status, 200);

  // El usuario B no se ve afectado y su sesión sigue en la tabla.
  assert.equal((await clienteB.get('/api/books')).status, 200);
  const { rows: sesionesB } = await consulta(
    `SELECT count(*)::int AS total FROM "session" WHERE sess->'user'->>'id' = $1`,
    [String(usuarioB.id)]
  );
  assert.equal(sesionesB[0].total, 1);

  const { rows: anonimasDespues } = await consulta(
    `SELECT count(*)::int AS total FROM "session" WHERE sess->'user' IS NULL`
  );
  assert.equal(anonimasDespues[0].total, 1);
});

test('dos degradaciones concurrentes no dejan la aplicación sin admins', { skip }, async () => {
  const emailA = emailUnico('admin-concurrente-a');
  const emailB = emailUnico('admin-concurrente-b');
  const adminA = await crearUsuario({ email: emailA, role: 'admin' });
  const adminB = await crearUsuario({ email: emailB, role: 'admin' });

  const clienteA = crearCliente(app);
  const clienteB = crearCliente(app);
  assert.equal((await clienteA.iniciarSesion(emailA, passwordPorDefecto)).status, 200);
  assert.equal((await clienteB.iniciarSesion(emailB, passwordPorDefecto)).status, 200);

  // Se degradan mutuamente en paralelo. El perdedor de la carrera puede ser
  // rechazado por `requireAdmin` con 403 si su rol ya se degradó cuando su
  // petición revalida la sesión (middleware/auth.js), o alcanzar el guard y
  // recibir 409 si llegó a pasar el middleware. Los dos desenlaces son
  // seguros: lo que nunca puede pasar es quedar sin administradores.
  const [respuestaA, respuestaB] = await Promise.all([
    clienteA.put(`/api/users/${adminB.id}/role`, { role: 'user' }),
    clienteB.put(`/api/users/${adminA.id}/role`, { role: 'user' }),
  ]);
  const estados = [respuestaA.status, respuestaB.status].sort();

  assert.equal(estados[0], 200, `respuestas: ${respuestaA.status}/${respuestaB.status}`);
  assert.ok(
    estados[1] === 403 || estados[1] === 409,
    `el perdedor debe ser 403 (rol ya degradado) o 409 (guard); respuestas: ${respuestaA.status}/${respuestaB.status}`
  );

  const { rows } = await consulta("SELECT count(*)::int AS total FROM users WHERE role = 'admin'");
  assert.equal(rows[0].total, 1, 'debe quedar exactamente un administrador');

  // Solo una de las dos degradaciones se aplicó: la otra no dejó rastro.
  const { rows: cambios } = await consulta(
    "SELECT count(*)::int AS total FROM audit_logs WHERE action = 'USER_ROLE_CHANGED'"
  );
  assert.equal(cambios[0].total, 1, 'solo debe aplicarse una degradación');
});

test(
  'el guard de último admin serializa dos bajas concurrentes contra PostgreSQL real',
  { skip },
  async () => {
    const adminA = await crearUsuario({ email: emailUnico('guard-a'), role: 'admin' });
    const adminB = await crearUsuario({ email: emailUnico('guard-b'), role: 'admin' });

    // Se llama al servicio sin pasar por HTTP: así las dos transacciones compiten
    // de verdad por el `ORDER BY id FOR UPDATE` del guard. Por HTTP, `requireAdmin`
    // puede rechazar con 403 al actor ya degradado antes de llegar al guard.
    const resultados = await Promise.all([
      authService.cambiarRolConGuarda(adminA.id, 'user'),
      authService.cambiarRolConGuarda(adminB.id, 'user'),
    ]);

    assert.deepEqual(
      resultados.map((resultado) => resultado.guardado).sort(),
      [false, true],
      'una transacción gana y la otra se revierte'
    );

    const { rows } = await consulta("SELECT count(*)::int AS total FROM users WHERE role = 'admin'");
    assert.equal(rows[0].total, 1, 'debe quedar exactamente un administrador');
  }
);

test('un rol degradado se rechaza de inmediato sin volver a iniciar sesión', { skip }, async () => {
  const email = emailUnico('degradado');
  const usuario = await crearUsuario({ email, role: 'admin' });
  const cliente = crearCliente(app);
  assert.equal((await cliente.iniciarSesion(email, passwordPorDefecto)).status, 200);

  assert.equal((await cliente.get('/api/users')).status, 200);

  // Cambio de rol directo en la base, como haría el panel de admin.
  await consulta("UPDATE users SET role = 'user' WHERE id = $1", [usuario.id]);

  const comoLector = await cliente.get('/api/users');
  assert.equal(comoLector.status, 403);
  assert.equal(comoLector.body.error, 'Acceso solo para administradores');

  // La sesión quedó sincronizada con el rol actual.
  const me = await cliente.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.role, 'user');

  // Sigue autenticado como lector para las rutas que solo exigen sesión.
  assert.equal((await cliente.get('/api/books')).status, 200);
});

test('si el usuario se elimina, su sesión se destruye y responde 401', { skip }, async () => {
  const email = emailUnico('eliminado');
  const usuario = await crearUsuario({ email });
  const cliente = crearCliente(app);
  assert.equal((await cliente.iniciarSesion(email, passwordPorDefecto)).status, 200);
  assert.equal((await cliente.get('/api/books')).status, 200);

  await consulta('DELETE FROM users WHERE id = $1', [usuario.id]);

  const despues = await cliente.get('/api/books');
  assert.equal(despues.status, 401);

  // La sesión se destruyó: la cookie vieja ya no autentica.
  const otraVez = await cliente.get('/api/books');
  assert.equal(otraVez.status, 401);
});

test('login, registro, cambio de rol y baja dejan audit_logs', { skip }, async () => {
  const emailAdmin = emailUnico('audit-admin');
  const emailVictima = emailUnico('audit-victima');
  const emailRegistro = emailUnico('audit-registro');

  const admin = await crearUsuario({ email: emailAdmin, role: 'admin' });
  const victima = await crearUsuario({ email: emailVictima });

  const registro = await crearCliente(app).registrar({
    name: 'Registro Auditado',
    email: emailRegistro,
    password: passwordPorDefecto,
  });
  assert.equal(registro.status, 201);

  const clienteVictima = crearCliente(app);
  assert.equal((await clienteVictima.iniciarSesion(emailVictima, passwordPorDefecto)).status, 200);
  assert.equal((await crearCliente(app).iniciarSesion(emailVictima, 'ClaveIncorrecta1')).status, 401);

  const clienteAdmin = crearCliente(app);
  assert.equal((await clienteAdmin.iniciarSesion(emailAdmin, passwordPorDefecto)).status, 200);

  const cambioRol = await clienteAdmin.put(`/api/users/${victima.id}/role`, {
    role: 'admin',
  });
  assert.equal(cambioRol.status, 200);

  const baja = await clienteAdmin.delete(`/api/users/${victima.id}`);
  assert.equal(baja.status, 200);

  const { rows } = await consulta(
    `SELECT action, actor_user_id, target_type, target_id, metadata, ip_address
       FROM audit_logs
      ORDER BY id`
  );
  const acciones = rows.map((fila) => fila.action);

  for (const accion of [
    'AUTH_REGISTER',
    'AUTH_LOGIN',
    'AUTH_LOGIN_FAILED',
    'USER_ROLE_CHANGED',
    'USER_DELETED',
  ]) {
    assert.ok(acciones.includes(accion), `falta ${accion} en ${JSON.stringify(acciones)}`);
  }

  const registroAuditado = rows.find((fila) => fila.action === 'AUTH_REGISTER');
  assert.equal(registroAuditado.actor_user_id, registro.body.user.id);
  assert.equal(registroAuditado.target_type, 'user');
  assert.equal(registroAuditado.target_id, registro.body.user.id);
  assert.deepEqual(registroAuditado.metadata, { email: emailRegistro });

  const loginFallido = rows.find((fila) => fila.action === 'AUTH_LOGIN_FAILED');
  assert.equal(loginFallido.actor_user_id, null);
  assert.equal(loginFallido.target_id, victima.id);
  assert.deepEqual(loginFallido.metadata, { email: emailVictima });

  const cambioAuditado = rows.find((fila) => fila.action === 'USER_ROLE_CHANGED');
  assert.equal(cambioAuditado.actor_user_id, admin.id);
  assert.equal(cambioAuditado.target_id, victima.id);
  assert.deepEqual(cambioAuditado.metadata, {
    previous_role: 'user',
    role: 'admin',
  });

  const bajaAuditada = rows.find((fila) => fila.action === 'USER_DELETED');
  assert.equal(bajaAuditada.actor_user_id, admin.id);
  assert.equal(bajaAuditada.target_id, victima.id);

  assert.ok(rows.every((fila) => typeof fila.ip_address === 'string' && fila.ip_address.length > 0));
});

test('users.name y users.email aceptan los límites de zod', { skip }, async () => {
  const { rows: columnas } = await consulta(
    `SELECT column_name, character_maximum_length
       FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'users'
        AND column_name IN ('name', 'email')
      ORDER BY column_name`
  );

  assert.deepEqual(
    columnas.map((columna) => [columna.column_name, columna.character_maximum_length]),
    [
      ['email', 254],
      ['name', 120],
    ]
  );

  const nombre = 'N'.repeat(120);
  const email = emailUnico('limite');
  const respuesta = await crearCliente(app).registrar({
    name: nombre,
    email,
    password: passwordPorDefecto,
  });

  assert.equal(respuesta.status, 201);
  assert.equal(respuesta.body.user.name.length, 120);

  const { rows } = await consulta('SELECT name FROM users WHERE email = $1', [email]);
  assert.equal(rows[0].name, nombre);
});
