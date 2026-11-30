// ============================================================
// test/unit/schemas.test.js
// Pruebas de los esquemas zod: casos válidos, casos inválidos y
// mensajes en español que ve el cliente de la API.
// ============================================================
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  GENEROS,
  ESTADOS_LECTURA,
  ROLES,
  CAMPOS_ORDEN,
  DIRECCIONES,
  registro,
  login,
  passwordActualizar,
  perfilActualizar,
  libroCrear,
  libroActualizar,
  consultaListado,
  consultaBusqueda,
  consultaExportacion,
  importacionLibros,
  MAX_LIBROS_IMPORTACION,
  consultaUsuarios,
  actualizarRol,
  idParams,
} = require('../../schemas');

/** Parsea y exige que falle, devolviendo los issues de zod. */
function exigirFallo(esquema, valor, contexto) {
  const resultado = esquema.safeParse(valor);
  assert.equal(resultado.success, false, `Se esperaba que fallara ${contexto || JSON.stringify(valor)}`);
  return resultado.error.issues;
}

/** Parsea y exige que sea válido, devolviendo el dato transformado. */
function exigirExito(esquema, valor, contexto) {
  const resultado = esquema.safeParse(valor);
  assert.equal(
    resultado.success,
    true,
    `Se esperaba que fuera válido ${contexto || JSON.stringify(valor)}: ` +
      (resultado.success ? '' : JSON.stringify(resultado.error.issues, null, 2))
  );
  return resultado.data;
}

/** Comprueba que algún issue tenga exactamente el mensaje en español. */
function exigirMensaje(issues, mensaje) {
  assert.ok(
    issues.some((issue) => issue.message === mensaje),
    `No apareció el mensaje «${mensaje}». Mensajes: ${JSON.stringify(issues.map((issue) => issue.message))}`
  );
}

/** Comprueba que un campo concreto tenga el mensaje indicado. */
function exigirMensajeEnCampo(issues, campo, mensaje) {
  assert.ok(
    issues.some((issue) => issue.path.join('.') === campo && issue.message === mensaje),
    `No apareció «${mensaje}» en el campo ${campo}. Issues: ` +
      JSON.stringify(issues.map((issue) => ({ campo: issue.path.join('.'), mensaje: issue.message })))
  );
}

// ------------------------------------------------------------
// Registro y login
// ------------------------------------------------------------
test('registro acepta datos válidos y normaliza nombre y correo', () => {
  const datos = exigirExito(registro, {
    name: '  Ana Pérez  ',
    email: '  ANA.PEREZ@Example.COM ',
    password: 'secreta1',
    confirmPassword: 'secreta1',
  });

  assert.deepEqual(datos, {
    name: 'Ana Pérez',
    email: 'ana.perez@example.com',
    password: 'secreta1',
    confirmPassword: 'secreta1',
  });
});

test('registro acepta datos sin confirmPassword porque es opcional', () => {
  const datos = exigirExito(registro, {
    name: 'Ana',
    email: 'ana@example.com',
    password: 'secreta1',
  });

  assert.equal(datos.confirmPassword, undefined);
});

test('registro rechaza un correo con formato inválido', () => {
  const issues = exigirFallo(registro, {
    name: 'Ana',
    email: 'ana-example.com',
    password: 'secreta1',
  });

  exigirMensajeEnCampo(issues, 'email', 'El correo no tiene un formato válido');
});

test('registro rechaza un correo ausente con un mensaje en español', () => {
  const issues = exigirFallo(registro, {
    name: 'Ana',
    password: 'secreta1',
  });

  exigirMensajeEnCampo(issues, 'email', 'El correo es obligatorio');
});

test('registro rechaza una contraseña débil', () => {
  const base = { name: 'Ana', email: 'ana@example.com' };

  exigirMensaje(
    exigirFallo(registro, { ...base, password: 'Ab1' }),
    'La contraseña debe tener al menos 8 caracteres'
  );
  exigirMensaje(
    exigirFallo(registro, { ...base, password: '12345678' }),
    'La contraseña debe incluir al menos una letra'
  );
  exigirMensaje(
    exigirFallo(registro, { ...base, password: 'abcdefgh' }),
    'La contraseña debe incluir al menos un número'
  );
});

test('registro rechaza una contraseña de más de 72 caracteres', () => {
  const issues = exigirFallo(registro, {
    name: 'Ana',
    email: 'ana@example.com',
    password: 'a1'.repeat(40),
  });

  exigirMensajeEnCampo(issues, 'password', 'La contraseña no puede superar los 72 caracteres');
});

test('registro aplica los límites de longitud del nombre', () => {
  const base = { email: 'ana@example.com', password: 'secreta1' };

  exigirMensajeEnCampo(
    exigirFallo(registro, { ...base, name: 'A' }),
    'name',
    'El nombre debe tener al menos 2 caracteres'
  );
  exigirMensajeEnCampo(
    exigirFallo(registro, { ...base, name: 'A'.repeat(121) }),
    'name',
    'El nombre no puede superar los 120 caracteres'
  );
});

test('registro rechaza una confirmación de contraseña distinta', () => {
  const issues = exigirFallo(registro, {
    name: 'Ana',
    email: 'ana@example.com',
    password: 'secreta1',
    confirmPassword: 'otraClave1',
  });

  exigirMensajeEnCampo(issues, 'confirmPassword', 'Las contraseñas no coinciden');
});

test('login acepta credenciales válidas y normaliza el correo', () => {
  const datos = exigirExito(login, {
    email: '  ANA@Example.COM ',
    password: 'secreta1',
  });

  assert.deepEqual(datos, { email: 'ana@example.com', password: 'secreta1' });
});

test('login rechaza un correo inválido y una contraseña vacía', () => {
  exigirMensajeEnCampo(
    exigirFallo(login, { email: 'no-es-un-correo', password: 'secreta1' }),
    'email',
    'El correo no tiene un formato válido'
  );
  exigirMensajeEnCampo(
    exigirFallo(login, { email: 'ana@example.com', password: '' }),
    'password',
    'La contraseña es obligatoria'
  );
});

// ------------------------------------------------------------
// Cambio de contraseña
// ------------------------------------------------------------
test('passwordActualizar acepta el cambio y descarta campos desconocidos', () => {
  const datos = exigirExito(passwordActualizar, {
    currentPassword: 'actual123',
    newPassword: 'nueva123',
    confirmPassword: 'nueva123',
    id: 99,
    role: 'admin',
  });

  assert.deepEqual(datos, {
    currentPassword: 'actual123',
    newPassword: 'nueva123',
    confirmPassword: 'nueva123',
  });
});

test('passwordActualizar acepta omitir confirmPassword', () => {
  const datos = exigirExito(passwordActualizar, {
    currentPassword: 'actual123',
    newPassword: 'nueva123',
  });

  assert.equal(datos.confirmPassword, undefined);
});

test('passwordActualizar exige la contraseña actual', () => {
  exigirMensajeEnCampo(
    exigirFallo(passwordActualizar, { newPassword: 'nueva123' }),
    'currentPassword',
    'La contraseña actual es obligatoria'
  );
  exigirMensajeEnCampo(
    exigirFallo(passwordActualizar, { currentPassword: '', newPassword: 'nueva123' }),
    'currentPassword',
    'La contraseña actual es obligatoria'
  );
});

test('passwordActualizar aplica a la nueva la misma política que el registro', () => {
  const casos = [
    ['Ab1', 'La contraseña debe tener al menos 8 caracteres'],
    ['12345678', 'La contraseña debe incluir al menos una letra'],
    ['abcdefgh', 'La contraseña debe incluir al menos un número'],
    ['a1'.repeat(40), 'La contraseña no puede superar los 72 caracteres'],
  ];

  for (const [newPassword, mensaje] of casos) {
    exigirMensajeEnCampo(
      exigirFallo(passwordActualizar, { currentPassword: 'actual123', newPassword }),
      'newPassword',
      mensaje
    );
  }
});

test('passwordActualizar rechaza una confirmación distinta', () => {
  const issues = exigirFallo(passwordActualizar, {
    currentPassword: 'actual123',
    newPassword: 'nueva123',
    confirmPassword: 'otra1234',
  });

  exigirMensajeEnCampo(issues, 'confirmPassword', 'Las contraseñas no coinciden');
});

// ------------------------------------------------------------
// Perfil
// ------------------------------------------------------------
test('perfilActualizar acepta solo los campos enviados', () => {
  assert.deepEqual(exigirExito(perfilActualizar, { name: '  Ana  ' }), {
    name: 'Ana',
  });
  assert.deepEqual(exigirExito(perfilActualizar, { avatar_url: 'https://example.com/a.png' }), {
    avatar_url: 'https://example.com/a.png',
  });
  assert.deepEqual(exigirExito(perfilActualizar, { avatar_url: '' }), {
    avatar_url: '',
  });
});

test('perfilActualizar rechaza una URL de avatar que no es http(s)', () => {
  const issues = exigirFallo(perfilActualizar, {
    avatar_url: 'ftp://example.com/a.png',
  });

  exigirMensajeEnCampo(issues, 'avatar_url', 'La URL del avatar debe ser http(s) válida o quedar vacía');
});

test('perfilActualizar rechaza un objeto vacío', () => {
  const issues = exigirFallo(perfilActualizar, {});

  exigirMensaje(issues, 'Enviá al menos un campo para actualizar');
});

test('perfilActualizar descarta campos desconocidos como role', () => {
  const datos = exigirExito(perfilActualizar, {
    name: 'Ana',
    role: 'admin',
  });

  assert.deepEqual(datos, { name: 'Ana' });
});

// ------------------------------------------------------------
// Libros
// ------------------------------------------------------------
test('libroCrear acepta un libro mínimo y aplica los valores por defecto', () => {
  const datos = exigirExito(libroCrear, {
    title: '  Dune  ',
    author: ' Frank Herbert ',
  });

  assert.deepEqual(datos, {
    title: 'Dune',
    author: 'Frank Herbert',
    genre: 'General',
    status: 'por_leer',
    rating: 0,
    notes: '',
    cover_url: '',
    pages_read: 0,
  });
});

test('libroCrear acepta un libro completo con tipos coercidos', () => {
  const datos = exigirExito(libroCrear, {
    title: 'Dune',
    author: 'Frank Herbert',
    genre: 'Ciencia ficción',
    status: 'leido',
    rating: '5',
    notes: 'Una relectura pendiente',
    cover_url: 'https://example.com/dune.jpg',
  });

  assert.equal(datos.genre, 'Ciencia ficción');
  assert.equal(datos.status, 'leido');
  assert.equal(datos.rating, 5);
});

test('libroCrear rechaza una calificación fuera de rango', () => {
  const base = { title: 'Dune', author: 'Frank Herbert' };

  exigirMensajeEnCampo(
    exigirFallo(libroCrear, { ...base, rating: 6 }),
    'rating',
    'La calificación debe estar entre 0 y 5'
  );
  exigirMensajeEnCampo(
    exigirFallo(libroCrear, { ...base, rating: -1 }),
    'rating',
    'La calificación debe estar entre 0 y 5'
  );
  exigirMensajeEnCampo(
    exigirFallo(libroCrear, { ...base, rating: 2.5 }),
    'rating',
    'La calificación debe ser un número entero'
  );
  exigirMensajeEnCampo(
    exigirFallo(libroCrear, { ...base, rating: 'no-es-numero' }),
    'rating',
    'La calificación debe ser un número entero'
  );
});

test('libroCrear rechaza un estado inválido', () => {
  const issues = exigirFallo(libroCrear, {
    title: 'Dune',
    author: 'Frank Herbert',
    status: 'terminado',
  });

  exigirMensajeEnCampo(issues, 'status', 'El estado debe ser uno de: por_leer, leyendo, leido, abandonado');
});

test('libroCrear rechaza un género fuera del catálogo', () => {
  const issues = exigirFallo(libroCrear, {
    title: 'Dune',
    author: 'Frank Herbert',
    genre: 'Fantasía épica',
  });

  exigirMensaje(issues, 'El género debe ser uno de: ' + GENEROS.join(', '));
});

test('libroCrear aplica los límites de longitud de sus campos', () => {
  const base = { title: 'Dune', author: 'Frank Herbert' };

  exigirMensajeEnCampo(
    exigirFallo(libroCrear, { ...base, title: 'T'.repeat(301) }),
    'title',
    'El título no puede superar los 300 caracteres'
  );
  exigirMensajeEnCampo(
    exigirFallo(libroCrear, { ...base, author: 'A'.repeat(201) }),
    'author',
    'El autor no puede superar los 200 caracteres'
  );
  exigirMensajeEnCampo(
    exigirFallo(libroCrear, { ...base, notes: 'N'.repeat(2001) }),
    'notes',
    'Las notas no pueden superar los 2000 caracteres'
  );
  exigirMensajeEnCampo(
    exigirFallo(libroCrear, { ...base, cover_url: 'https://example.com/' + 'a'.repeat(500) }),
    'cover_url',
    'La portada no puede superar los 500 caracteres'
  );
});

test('libroCrear rechaza un título vacío o solo con espacios', () => {
  const issues = exigirFallo(libroCrear, {
    title: '   ',
    author: 'Frank Herbert',
  });

  exigirMensajeEnCampo(issues, 'title', 'El título es obligatorio');
});

test('libroCrear rechaza título y autor ausentes', () => {
  const issues = exigirFallo(libroCrear, {});

  exigirMensajeEnCampo(issues, 'title', 'El título es obligatorio');
  exigirMensajeEnCampo(issues, 'author', 'El autor es obligatorio');
});

test('libroCrear rechaza una portada que no es URL http(s) ni ruta local', () => {
  const issues = exigirFallo(libroCrear, {
    title: 'Dune',
    author: 'Frank Herbert',
    cover_url: 'javascript:alert(1)',
  });

  exigirMensajeEnCampo(
    issues,
    'cover_url',
    'La portada debe ser una URL http(s), una ruta local que empiece con / o quedar vacía'
  );
});

test('libroCrear acepta las rutas locales que devuelve el endpoint de portada', () => {
  for (const cover_url of ['/api/books/7/cover', '/assets/img/portadas/dune.jpg']) {
    const datos = exigirExito(libroCrear, {
      title: 'Dune',
      author: 'Frank Herbert',
      cover_url,
    });
    assert.equal(datos.cover_url, cover_url);
  }

  // El doble slash apunta a otro origen y debe seguir rechazándose.
  exigirFallo(libroCrear, {
    title: 'Dune',
    author: 'Frank Herbert',
    cover_url: '//evil.example.com/portada.png',
  });
});

test('libroCrear descarta campos desconocidos como id y user_id', () => {
  const datos = exigirExito(libroCrear, {
    title: 'Dune',
    author: 'Frank Herbert',
    id: 99,
    user_id: 1234,
  });

  assert.equal('id' in datos, false);
  assert.equal('user_id' in datos, false);
});

test('libroActualizar acepta cambios parciales y coerciona la calificación', () => {
  const datos = exigirExito(libroActualizar, { rating: '4' });

  assert.deepEqual(datos, { rating: 4 });
});

test('libroActualizar rechaza un objeto vacío', () => {
  const issues = exigirFallo(libroActualizar, {});

  exigirMensaje(issues, 'Enviá al menos un campo para actualizar');
});

test('libroActualizar rechaza campos con valores inválidos', () => {
  const issues = exigirFallo(libroActualizar, { status: 'terminado' });

  exigirMensajeEnCampo(issues, 'status', 'El estado debe ser uno de: por_leer, leyendo, leido, abandonado');
});

// ------------------------------------------------------------
// Libros: progreso de lectura
// ------------------------------------------------------------
test('libroCrear acepta páginas y fechas con coerción y conserva AAAA-MM-DD', () => {
  const datos = exigirExito(libroCrear, {
    title: 'Dune',
    author: 'Frank Herbert',
    pages_total: '500',
    pages_read: '320',
    started_at: '2026-01-05',
    finished_at: '2026-02-01',
  });

  assert.equal(datos.pages_total, 500);
  assert.equal(datos.pages_read, 320);
  assert.equal(datos.started_at, '2026-01-05');
  assert.equal(datos.finished_at, '2026-02-01');
});

test('libroCrear acepta leer las últimas páginas sin fecha de fin', () => {
  const datos = exigirExito(libroCrear, {
    title: 'Dune',
    author: 'Frank Herbert',
    pages_total: 500,
    pages_read: 500,
  });

  assert.equal(datos.pages_read, 500);
  assert.equal(datos.finished_at, undefined);
});

test('libroCrear rechaza páginas totales no positivas o no enteras', () => {
  const base = { title: 'Dune', author: 'Frank Herbert' };

  for (const pages_total of [0, -1, 2.5, 'muchas']) {
    exigirMensajeEnCampo(
      exigirFallo(libroCrear, { ...base, pages_total }),
      'pages_total',
      pages_total === 2.5 || pages_total === 'muchas'
        ? 'Las páginas totales deben ser un número entero'
        : 'Las páginas totales deben ser mayores que cero'
    );
  }
});

test('libroCrear rechaza páginas leídas negativas o no enteras', () => {
  const base = { title: 'Dune', author: 'Frank Herbert' };

  exigirMensajeEnCampo(
    exigirFallo(libroCrear, { ...base, pages_read: -1 }),
    'pages_read',
    'Las páginas leídas no pueden ser negativas'
  );
  exigirMensajeEnCampo(
    exigirFallo(libroCrear, { ...base, pages_read: 1.5 }),
    'pages_read',
    'Las páginas leídas deben ser un número entero'
  );
  exigirMensajeEnCampo(
    exigirFallo(libroCrear, { ...base, pages_read: 'unas cuantas' }),
    'pages_read',
    'Las páginas leídas deben ser un número entero'
  );
});

test('libroCrear exige que las páginas leídas no superen las totales', () => {
  const issues = exigirFallo(libroCrear, {
    title: 'Dune',
    author: 'Frank Herbert',
    pages_total: 100,
    pages_read: 101,
  });

  exigirMensajeEnCampo(issues, 'pages_read', 'Las páginas leídas no pueden superar las páginas totales');
});

test('libroCrear valida el calendario y el orden de las fechas', () => {
  const base = { title: 'Dune', author: 'Frank Herbert' };

  exigirMensajeEnCampo(
    exigirFallo(libroCrear, { ...base, started_at: '2026-02-30' }),
    'started_at',
    'La fecha de inicio debe ser una fecha válida con formato AAAA-MM-DD'
  );
  exigirMensajeEnCampo(
    exigirFallo(libroCrear, { ...base, started_at: '05/01/2026' }),
    'started_at',
    'La fecha de inicio debe ser una fecha válida con formato AAAA-MM-DD'
  );
  exigirMensajeEnCampo(
    exigirFallo(libroCrear, { ...base, finished_at: '2026-02-01' }),
    'finished_at',
    'La fecha de fin requiere una fecha de inicio'
  );
  exigirMensajeEnCampo(
    exigirFallo(libroCrear, {
      ...base,
      started_at: '2026-02-10',
      finished_at: '2026-02-01',
    }),
    'finished_at',
    'La fecha de fin no puede ser anterior a la fecha de inicio'
  );
});

test('libroActualizar permite limpiar páginas y fechas con null', () => {
  assert.deepEqual(exigirExito(libroActualizar, { pages_total: null }), { pages_total: null });
  assert.deepEqual(exigirExito(libroActualizar, { started_at: null, finished_at: null }), {
    started_at: null,
    finished_at: null,
  });
});

test('libroActualizar valida el progreso solo con los campos enviados', () => {
  exigirMensajeEnCampo(
    exigirFallo(libroActualizar, { pages_total: 100, pages_read: 101 }),
    'pages_read',
    'Las páginas leídas no pueden superar las páginas totales'
  );
  // Sin started_at en el cuerpo, el inicio puede estar en la fila: la
  // restricción de PostgreSQL decide y el controlador responde 400.
  assert.deepEqual(exigirExito(libroActualizar, { finished_at: '2026-02-01' }), {
    finished_at: '2026-02-01',
  });
  exigirMensajeEnCampo(
    exigirFallo(libroActualizar, { started_at: null, finished_at: '2026-02-01' }),
    'finished_at',
    'La fecha de fin requiere una fecha de inicio'
  );
});

// ------------------------------------------------------------
// Listado y búsqueda
// ------------------------------------------------------------
test('consultaListado aplica los valores por defecto', () => {
  const datos = exigirExito(consultaListado, {});

  assert.equal(datos.page, 1);
  assert.equal(datos.limit, 20);
  assert.equal(datos.q, undefined);
  assert.equal(datos.search, undefined);
  assert.equal(datos.status, undefined);
  assert.equal(datos.sort, 'updated_at');
  assert.equal(datos.order, 'desc');
  assert.equal(datos.scope, 'mine');
  assert.equal(datos.all, undefined);
});

test('consultaListado convierte page y limit a números', () => {
  const datos = exigirExito(consultaListado, { page: '2', limit: '50' });

  assert.equal(datos.page, 2);
  assert.equal(datos.limit, 50);
});

test('consultaListado trata los parámetros vacíos como ausentes', () => {
  const datos = exigirExito(consultaListado, {
    page: '',
    limit: '',
    q: '',
    search: '',
    status: '',
    sort: '',
    order: '',
    scope: '',
    all: '',
  });

  assert.equal(datos.page, 1);
  assert.equal(datos.limit, 20);
  assert.equal(datos.q, undefined);
  assert.equal(datos.search, undefined);
  assert.equal(datos.status, undefined);
  assert.equal(datos.sort, 'updated_at');
  assert.equal(datos.order, 'desc');
  assert.equal(datos.scope, 'mine');
  assert.equal(datos.all, undefined);
});

test('consultaListado rechaza page y limit fuera de rango', () => {
  exigirMensajeEnCampo(
    exigirFallo(consultaListado, { page: '0' }),
    'page',
    'page debe ser mayor o igual a 1'
  );
  exigirMensajeEnCampo(exigirFallo(consultaListado, { page: '1000001' }), 'page', 'page es demasiado grande');
  exigirMensajeEnCampo(
    exigirFallo(consultaListado, { page: 'abc' }),
    'page',
    'page debe ser un número entero'
  );
  exigirMensajeEnCampo(
    exigirFallo(consultaListado, { page: '1.5' }),
    'page',
    'page debe ser un número entero'
  );
  exigirMensajeEnCampo(
    exigirFallo(consultaListado, { limit: '0' }),
    'limit',
    'limit debe estar entre 1 y 100'
  );
  exigirMensajeEnCampo(
    exigirFallo(consultaListado, { limit: '101' }),
    'limit',
    'limit debe estar entre 1 y 100'
  );
  exigirMensajeEnCampo(
    exigirFallo(consultaListado, { limit: 'muchos' }),
    'limit',
    'limit debe ser un número entero'
  );
});

test('consultaListado rechaza un orden no permitido', () => {
  exigirMensajeEnCampo(
    exigirFallo(consultaListado, { sort: 'title; DROP TABLE books' }),
    'sort',
    'sort debe ser uno de: ' + CAMPOS_ORDEN.join(', ')
  );
  exigirMensajeEnCampo(
    exigirFallo(consultaListado, { sort: '__proto__' }),
    'sort',
    'sort debe ser uno de: ' + CAMPOS_ORDEN.join(', ')
  );
  exigirMensajeEnCampo(
    exigirFallo(consultaListado, { order: 'sideways' }),
    'order',
    'order debe ser uno de: ' + DIRECCIONES.join(', ')
  );
});

test('consultaListado acepta sort y order válidos', () => {
  const datos = exigirExito(consultaListado, {
    sort: 'title',
    order: 'asc',
  });

  assert.equal(datos.sort, 'title');
  assert.equal(datos.order, 'asc');
});

test('consultaListado rechaza un estado y una búsqueda inválidos', () => {
  exigirMensajeEnCampo(
    exigirFallo(consultaListado, { status: 'terminado' }),
    'status',
    'El estado debe ser uno de: por_leer, leyendo, leido, abandonado'
  );
  exigirMensajeEnCampo(
    exigirFallo(consultaListado, { q: 'q'.repeat(101) }),
    'q',
    'q no puede superar los 100 caracteres'
  );
});

test('consultaListado convierte all a booleano y rechaza otros valores', () => {
  assert.equal(exigirExito(consultaListado, { all: 'true' }).all, true);
  assert.equal(exigirExito(consultaListado, { all: 'false' }).all, false);

  exigirMensajeEnCampo(exigirFallo(consultaListado, { all: 'quizas' }), 'all', 'all debe ser true o false');
});

test('consultaListado acepta search como alias de q y valida su longitud', () => {
  const datos = exigirExito(consultaListado, { search: '  García Márquez  ' });
  assert.equal(datos.search, 'García Márquez');
  assert.equal(datos.q, undefined);

  exigirMensajeEnCampo(
    exigirFallo(consultaListado, { search: 's'.repeat(101) }),
    'search',
    'search no puede superar los 100 caracteres'
  );
});

test('consultaListado valida el alcance del listado', () => {
  assert.equal(exigirExito(consultaListado, { scope: 'all' }).scope, 'all');
  assert.equal(exigirExito(consultaListado, { scope: 'mine' }).scope, 'mine');

  exigirMensajeEnCampo(
    exigirFallo(consultaListado, { scope: 'todo' }),
    'scope',
    'scope debe ser uno de: mine, all'
  );
});

test('consultaExportacion acepta json y csv y rechaza otros formatos', () => {
  assert.equal(exigirExito(consultaExportacion, {}).format, 'json');
  assert.equal(exigirExito(consultaExportacion, { format: 'json' }).format, 'json');
  assert.equal(exigirExito(consultaExportacion, { format: 'csv' }).format, 'csv');

  exigirMensajeEnCampo(
    exigirFallo(consultaExportacion, { format: 'xml' }),
    'format',
    'format debe ser uno de: json, csv'
  );
});

test('importacionLibros acepta hasta 100 libros y aplica valores por defecto', () => {
  assert.equal(MAX_LIBROS_IMPORTACION, 100);

  const datos = exigirExito(importacionLibros, [
    { title: '  Dune  ', author: ' Frank Herbert ' },
    { title: 'Rayuela', author: 'Julio Cortázar', status: 'leido', rating: '5' },
  ]);

  assert.equal(datos.length, 2);
  assert.deepEqual(datos[0], {
    title: 'Dune',
    author: 'Frank Herbert',
    genre: 'General',
    status: 'por_leer',
    rating: 0,
    notes: '',
    cover_url: '',
    pages_read: 0,
  });
  assert.equal(datos[1].rating, 5);
});

test('importacionLibros rechaza más de 100 libros y elementos inválidos', () => {
  const cien = Array.from({ length: 100 }, (_, indice) => ({
    title: `Libro ${indice}`,
    author: 'Auto',
  }));
  assert.equal(exigirExito(importacionLibros, cien).length, 100);

  exigirMensaje(
    exigirFallo(importacionLibros, [...cien, { title: 'Uno más', author: 'Auto' }]),
    'No se pueden importar más de 100 libros por solicitud'
  );
  exigirMensajeEnCampo(
    exigirFallo(importacionLibros, [{ title: 'Sin autor' }]),
    '0.author',
    'El autor es obligatorio'
  );
});

test('importacionLibros exige un arreglo como cuerpo', () => {
  exigirMensaje(
    exigirFallo(importacionLibros, { title: 'Dune', author: 'Frank Herbert' }),
    'El cuerpo debe ser un arreglo de libros'
  );
});

test('consultaBusqueda es el mismo esquema que consultaListado', () => {
  assert.equal(consultaBusqueda, consultaListado);
});

// ------------------------------------------------------------
// Usuarios (panel de administración)
// ------------------------------------------------------------
test('consultaUsuarios aplica valores por defecto y valida el rol', () => {
  const porDefecto = exigirExito(consultaUsuarios, {});
  assert.equal(porDefecto.page, 1);
  assert.equal(porDefecto.limit, 20);
  assert.equal(porDefecto.role, undefined);

  assert.equal(exigirExito(consultaUsuarios, { role: 'admin' }).role, 'admin');

  exigirMensajeEnCampo(
    exigirFallo(consultaUsuarios, { role: 'superadmin' }),
    'role',
    'role debe ser uno de: ' + ROLES.join(', ')
  );
});

test('consultaUsuarios valida página, límite y búsqueda', () => {
  exigirMensajeEnCampo(
    exigirFallo(consultaUsuarios, { page: '0' }),
    'page',
    'page debe ser mayor o igual a 1'
  );
  exigirMensajeEnCampo(
    exigirFallo(consultaUsuarios, { limit: '101' }),
    'limit',
    'limit debe estar entre 1 y 100'
  );
  exigirMensajeEnCampo(
    exigirFallo(consultaUsuarios, { q: 'q'.repeat(101) }),
    'q',
    'q no puede superar los 100 caracteres'
  );
});

test('actualizarRol solo acepta roles del catálogo', () => {
  assert.deepEqual(exigirExito(actualizarRol, { role: 'visitante' }), {
    role: 'visitante',
  });

  exigirMensajeEnCampo(
    exigirFallo(actualizarRol, { role: 'root' }),
    'role',
    'El rol debe ser uno de: ' + ROLES.join(', ')
  );
});

// ------------------------------------------------------------
// Parámetros de ruta y catálogos
// ------------------------------------------------------------
test('idParams convierte el id y rechaza valores inválidos', () => {
  assert.deepEqual(exigirExito(idParams, { id: '42' }), { id: 42 });

  exigirMensajeEnCampo(exigirFallo(idParams, { id: 'abc' }), 'id', 'El id debe ser numérico');
  exigirMensajeEnCampo(exigirFallo(idParams, { id: '0' }), 'id', 'El id debe ser mayor que cero');
  exigirMensajeEnCampo(exigirFallo(idParams, { id: '1.5' }), 'id', 'El id debe ser un número entero');
  // z.coerce.number() convierte `undefined` en NaN antes de aplicar
  // required_error, así que el mensaje real para un id ausente es el de tipo.
  exigirMensajeEnCampo(exigirFallo(idParams, {}), 'id', 'El id debe ser numérico');
});

test('los catálogos exportados conservan los valores de la base', () => {
  assert.deepEqual(GENEROS, [
    'General',
    'Ficción',
    'No ficción',
    'Fantasía',
    'Ciencia ficción',
    'Romance',
    'Terror',
    'Misterio',
    'Historia',
    'Filosofía',
    'Ensayo',
    'Biografía',
    'Ciencia',
    'Tecnología',
    'Autoayuda',
    'Poesía',
    'Cómic',
    'Otro',
  ]);
  assert.deepEqual(ESTADOS_LECTURA, ['por_leer', 'leyendo', 'leido', 'abandonado']);
  assert.deepEqual(ROLES, ['user', 'admin', 'visitante']);
  assert.deepEqual(CAMPOS_ORDEN, ['updated_at', 'title', 'author', 'rating']);
  assert.deepEqual(DIRECCIONES, ['asc', 'desc']);
});
