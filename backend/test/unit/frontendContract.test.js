// ============================================================
// test/unit/frontendContract.test.js
// Contrato entre las páginas del frontend y los esquemas zod.
//
// El frontend es vanilla y sin build, así que se lee el HTML tal cual.
// Si un formulario ofrece una opción o un límite que el backend rechaza,
// el usuario ve un 400 «Datos inválidos» después de que la interfaz le
// dijo que sus datos eran válidos. Estas pruebas evitan que la deriva
// entre ambos lados vuelva a aparecer.
// ============================================================
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  GENEROS,
  registro,
  passwordActualizar,
  perfilActualizar,
  libroCrear,
  libroActualizar,
} = require('../../schemas');

const RUTA_PAGINAS = path.join(__dirname, '..', '..', '..', 'frontend', 'pages');
const PAGINAS_CON_FORMULARIO_DE_LIBRO = ['create-item.html', 'edit-item.html'];

function leerPagina(nombre) {
  return fs.readFileSync(path.join(RUTA_PAGINAS, nombre), 'utf8');
}

/** Devuelve la primera etiqueta que cumple el patrón, o falla con contexto. */
function buscarEtiqueta(html, patron, descripcion) {
  const coincidencia = html.match(patron);
  assert.ok(coincidencia, `No se encontró ${descripcion}`);
  return coincidencia[0];
}

/** Valor de un atributo HTML de la etiqueta indicada, o null si no está. */
function atributo(etiqueta, nombre) {
  const coincidencia = etiqueta.match(new RegExp(`\\b${nombre}="([^"]*)"`));
  return coincidencia ? coincidencia[1] : null;
}

/** Etiqueta <input> o <textarea> del campo con ese id. */
function campo(html, id) {
  return buscarEtiqueta(
    html,
    new RegExp(`<(?:input|textarea)\\b[^>]*\\sid="${id}"[^>]*>`, 'i'),
    `el campo #${id}`
  );
}

/** `<option value>` dentro de `<select id="genre">`. */
function opcionesGenero(html) {
  const select = html.match(/<select\b[^>]*\sid="genre"[^>]*>([\s\S]*?)<\/select>/i);
  assert.ok(select, 'La página debe incluir un <select id="genre">');
  return [...select[1].matchAll(/<option\b[^>]*\bvalue="([^"]*)"/gi)].map((coincidencia) => coincidencia[1]);
}

/**
 * Mayor valor `n` aceptado por el predicado. Asume que la aceptación es
 * monotónica (se acepta desde `desde` hasta un máximo) y hace búsqueda
 * binaria, así el test no repite los límites del backend a mano.
 */
function mayorAceptado(esValido, desde = 1) {
  assert.equal(esValido(desde), true, `El sondeo debe empezar en un valor válido (${desde})`);
  let bajo = desde;
  let alto = desde * 2;
  while (esValido(alto)) {
    bajo = alto;
    alto *= 2;
    assert.ok(alto <= 1_000_000, 'No se encontró el máximo aceptado');
  }
  while (alto - bajo > 1) {
    const medio = Math.floor((bajo + alto) / 2);
    if (esValido(medio)) bajo = medio;
    else alto = medio;
  }
  return bajo;
}

/** Mínimo de contraseña que acepta schemas/auth.js, por sondeo conductual. */
function minimoPasswordRegistro() {
  for (let largo = 1; largo <= 20; largo += 1) {
    const password = ('a1' + 'x'.repeat(20)).slice(0, largo);
    const resultado = registro.safeParse({ name: 'Ana', email: 'ana@example.com', password });
    if (resultado.success) return largo;
  }
  assert.fail('No se encontró el mínimo de contraseña de schemas/auth.js');
}

/** Máximo de contraseña que acepta schemas/auth.js, por sondeo conductual. */
function maximoPasswordRegistro() {
  const minimo = minimoPasswordRegistro();
  return mayorAceptado(
    (largo) =>
      registro.safeParse({
        name: 'Ana',
        email: 'ana@example.com',
        password: ('a1' + 'x'.repeat(200)).slice(0, largo),
      }).success,
    minimo
  );
}

/** Mínimo que acepta el cambio de contraseña, por sondeo conductual. */
function minimoPasswordCambio() {
  for (let largo = 1; largo <= 20; largo += 1) {
    const password = ('a1' + 'x'.repeat(20)).slice(0, largo);
    const resultado = passwordActualizar.safeParse({ currentPassword: 'actual1', newPassword: password });
    if (resultado.success) return largo;
  }
  assert.fail('No se encontró el mínimo de newPassword de schemas/auth.js');
}

/** Máximo que acepta el cambio de contraseña, por sondeo conductual. */
function maximoPasswordCambio() {
  return mayorAceptado(
    (largo) =>
      passwordActualizar.safeParse({
        currentPassword: 'actual1',
        newPassword: ('a1' + 'x'.repeat(200)).slice(0, largo),
      }).success,
    minimoPasswordCambio()
  );
}

/** Mínimo del nombre de perfil que acepta schemas/auth.js. */
function minimoNombrePerfil() {
  for (let largo = 1; largo <= 10; largo += 1) {
    if (perfilActualizar.safeParse({ name: 'N'.repeat(largo) }).success) return largo;
  }
  assert.fail('No se encontró el mínimo de name de schemas/auth.js');
}

/** Máximo del nombre de perfil que acepta schemas/auth.js. */
function maximoNombrePerfil() {
  return mayorAceptado(
    (largo) => perfilActualizar.safeParse({ name: 'N'.repeat(largo) }).success,
    minimoNombrePerfil()
  );
}

// ------------------------------------------------------------
// Catálogo de géneros
// ------------------------------------------------------------
test('todos los géneros que ofrece la UI existen en el catálogo del backend', () => {
  for (const pagina of PAGINAS_CON_FORMULARIO_DE_LIBRO) {
    const valores = opcionesGenero(leerPagina(pagina));
    assert.ok(valores.length > 0, `${pagina} no ofrece ningún género`);

    const rechazados = valores.filter((valor) => !GENEROS.includes(valor));
    assert.deepEqual(
      rechazados,
      [],
      `${pagina} ofrece géneros que zod rechaza con 400: ${JSON.stringify(rechazados)}`
    );
  }
});

test('los esquemas aceptan cualquier género que ofrezca la UI al crear o editar', () => {
  for (const pagina of PAGINAS_CON_FORMULARIO_DE_LIBRO) {
    for (const valor of opcionesGenero(leerPagina(pagina))) {
      const crear = libroCrear.safeParse({ title: 'Título', author: 'Autor', genre: valor });
      assert.equal(
        crear.success,
        true,
        `El alta rechaza el género «${valor}» que ofrece ${pagina}: ` +
          (crear.success ? '' : JSON.stringify(crear.error.issues))
      );

      const editar = libroActualizar.safeParse({ genre: valor });
      assert.equal(
        editar.success,
        true,
        `La edición rechaza el género «${valor}» que ofrece ${pagina}: ` +
          (editar.success ? '' : JSON.stringify(editar.error.issues))
      );
    }
  }
});

test('crear y editar libro ofrecen el mismo catálogo de géneros', () => {
  const [crear, editar] = PAGINAS_CON_FORMULARIO_DE_LIBRO.map((pagina) => opcionesGenero(leerPagina(pagina)));
  assert.deepEqual(editar, crear, 'Las dos páginas deben ofrecer los géneros en el mismo orden');
});

// ------------------------------------------------------------
// Contraseña de registro
// ------------------------------------------------------------
test('register.html no acepta contraseñas que el backend rechazaría', () => {
  const html = leerPagina('register.html');
  const input = campo(html, 'password');
  const minlength = Number(atributo(input, 'minlength'));
  const maxlength = Number(atributo(input, 'maxlength'));

  assert.ok(Number.isInteger(minlength), 'register.html debe declarar minlength en #password');
  assert.ok(
    minlength >= minimoPasswordRegistro(),
    `register.html exige ${minlength} caracteres y schemas/auth.js al menos ${minimoPasswordRegistro()}`
  );

  assert.ok(Number.isInteger(maxlength), 'register.html debe declarar maxlength en #password');
  assert.ok(
    maxlength <= maximoPasswordRegistro(),
    `register.html permite ${maxlength} caracteres y schemas/auth.js rechaza más de ${maximoPasswordRegistro()}`
  );
});

// ------------------------------------------------------------
// Perfil y cambio de contraseña
// ------------------------------------------------------------
test('profile.html no acepta contraseñas nuevas que el backend rechazaría', () => {
  const html = leerPagina('profile.html');
  const nueva = campo(html, 'new-password');
  const confirmacion = campo(html, 'confirm-new-password');

  for (const [id, input] of [
    ['#new-password', nueva],
    ['#confirm-new-password', confirmacion],
  ]) {
    const minlength = Number(atributo(input, 'minlength'));
    const maxlength = Number(atributo(input, 'maxlength'));

    assert.ok(Number.isInteger(minlength), `profile.html debe declarar minlength en ${id}`);
    assert.ok(
      minlength >= minimoPasswordCambio(),
      `profile.html exige ${minlength} caracteres en ${id} y schemas/auth.js al menos ${minimoPasswordCambio()}`
    );
    assert.ok(Number.isInteger(maxlength), `profile.html debe declarar maxlength en ${id}`);
    assert.ok(
      maxlength <= maximoPasswordCambio(),
      `profile.html permite ${maxlength} caracteres en ${id} y schemas/auth.js rechaza más de ${maximoPasswordCambio()}`
    );
  }

  const ayuda = buscarEtiqueta(
    html,
    /<p\b[^>]*\sid="new-password-ayuda"[^>]*>([\s\S]*?)<\/p>/i,
    'profile.html debe incluir la ayuda #new-password-ayuda'
  );
  assert.match(ayuda, /Mínimo 8 caracteres/);
  assert.match(ayuda, /letra/i);
  assert.match(ayuda, /número/i);
});

test('profile.html usa los mismos límites de nombre y avatar que el backend', () => {
  const html = leerPagina('profile.html');
  const nombre = campo(html, 'profile-name');
  const avatar = campo(html, 'profile-avatar');

  assert.ok(
    Number(atributo(nombre, 'minlength')) >= minimoNombrePerfil(),
    'profile.html debe exigir al menos el mínimo de nombre del backend'
  );
  assert.ok(
    Number(atributo(nombre, 'maxlength')) <= maximoNombrePerfil(),
    'profile.html no debe permitir nombres más largos que el backend'
  );
  assert.ok(
    Number(atributo(avatar, 'maxlength')) <= 500,
    'profile.html no debe permitir URLs de avatar más largas que el backend'
  );
});

// ------------------------------------------------------------
// Límites de longitud de los formularios de libro
// ------------------------------------------------------------
test('los maxlength de los formularios no superan los límites de los esquemas', () => {
  const limites = {
    title: mayorAceptado((largo) => libroCrear.safeParse({ title: 'T'.repeat(largo), author: 'A' }).success),
    author: mayorAceptado((largo) => libroCrear.safeParse({ title: 'T', author: 'A'.repeat(largo) }).success),
    notes: mayorAceptado(
      (largo) => libroCrear.safeParse({ title: 'T', author: 'A', notes: 'N'.repeat(largo) }).success
    ),
  };

  for (const pagina of PAGINAS_CON_FORMULARIO_DE_LIBRO) {
    const html = leerPagina(pagina);
    for (const [id, limite] of Object.entries(limites)) {
      const maxlength = Number(atributo(campo(html, id), 'maxlength'));
      assert.ok(Number.isInteger(maxlength), `${pagina} debe declarar maxlength en #${id}`);
      assert.ok(
        maxlength <= limite,
        `${pagina} permite ${maxlength} caracteres en #${id} y schemas/books.js rechaza más de ${limite}`
      );
    }
  }
});

// ------------------------------------------------------------
// Progreso de lectura
// ------------------------------------------------------------
test('los formularios ofrecen los campos de progreso con tipos y mínimos alineados', () => {
  for (const pagina of PAGINAS_CON_FORMULARIO_DE_LIBRO) {
    const html = leerPagina(pagina);
    const total = campo(html, 'pages_total');
    const leidas = campo(html, 'pages_read');

    assert.equal(atributo(total, 'type'), 'number', `${pagina}: #pages_total debe ser numérico`);
    assert.equal(atributo(total, 'min'), '1', `${pagina}: #pages_total debe empezar en 1`);
    assert.equal(atributo(leidas, 'type'), 'number', `${pagina}: #pages_read debe ser numérico`);
    assert.equal(atributo(leidas, 'min'), '0', `${pagina}: #pages_read debe empezar en 0`);
    assert.equal(atributo(campo(html, 'started_at'), 'type'), 'date', `${pagina}: #started_at`);
    assert.equal(atributo(campo(html, 'finished_at'), 'type'), 'date', `${pagina}: #finished_at`);

    for (const errorId of [
      'pages_total-error',
      'pages_read-error',
      'started_at-error',
      'finished_at-error',
    ]) {
      assert.match(html, new RegExp(`id="${errorId}"`), `${pagina} debe incluir #${errorId}`);
    }
  }
});

test('la ayuda de notas anuncia el máximo real del backend', () => {
  const maxNotas = mayorAceptado(
    (largo) => libroCrear.safeParse({ title: 'T', author: 'A', notes: 'N'.repeat(largo) }).success
  );

  for (const pagina of PAGINAS_CON_FORMULARIO_DE_LIBRO) {
    const ayuda = buscarEtiqueta(
      leerPagina(pagina),
      /<p\b[^>]*\sid="notes-ayuda"[^>]*>([\s\S]*?)<\/p>/i,
      `${pagina} debe incluir la ayuda #notes-ayuda`
    );
    assert.match(
      ayuda,
      new RegExp(`Máximo ${maxNotas} caracteres`),
      `La ayuda de notas de ${pagina} no coincide con el máximo de ${maxNotas} caracteres`
    );
  }
});

// ------------------------------------------------------------
// Portada local
// ------------------------------------------------------------
test('los formularios suben portadas con los formatos que acepta el backend', () => {
  for (const pagina of PAGINAS_CON_FORMULARIO_DE_LIBRO) {
    const html = leerPagina(pagina);
    const input = campo(html, 'cover_file');

    assert.equal(atributo(input, 'type'), 'file', `${pagina}: #cover_file debe ser type=file`);
    const accept = atributo(input, 'accept') || '';
    for (const tipo of ['image/png', 'image/jpeg', 'image/webp']) {
      assert.ok(accept.includes(tipo), `${pagina}: #cover_file debe aceptar ${tipo}`);
    }

    assert.match(html, /id="cover_file-error"/, `${pagina} debe incluir #cover_file-error`);
    assert.match(html, /id="cover_file-ayuda"/, `${pagina} debe incluir #cover_file-ayuda`);
    assert.doesNotMatch(
      html,
      /<(?:input|textarea)\b[^>]*\sid="cover_url"/i,
      `${pagina} ya no debe ofrecer el campo de URL de portada`
    );
  }

  assert.match(
    leerPagina('edit-item.html'),
    /id="btn-quitar-portada"/,
    'edit-item.html debe permitir quitar la portada'
  );
});
