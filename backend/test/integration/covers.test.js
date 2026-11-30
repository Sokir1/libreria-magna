// ============================================================
// test/integration/covers.test.js
// Portadas locales contra PostgreSQL real: subida binaria, archivo
// en disco, servido con ETag, aislamiento por dueño y borrado.
//
// Requiere TEST_DATABASE_URL. Sin esa variable la suite se omite y
// `npm test` sigue en verde; ver docs/PRUEBAS-INTEGRACION.md.
// ============================================================
process.env.NODE_ENV = 'test';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');

// config/env.js lee COVERS_DIR al cargarse: debe definirse antes de app.js.
const DIRECTORIO_PORTADAS = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-portadas-integracion-'));
process.env.COVERS_DIR = DIRECTORIO_PORTADAS;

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

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('portada de integración'),
]);
const WEBP = (() => {
  const buffer = Buffer.alloc(16);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(8, 4);
  buffer.write('WEBP', 8, 'ascii');
  buffer.write('VP8 ', 12, 'ascii');
  return buffer;
})();

const skip = motivoSkip;

before(async () => {
  if (disponible) await prepararSuite();
});

beforeEach(async () => {
  if (!disponible) return;
  await limpiar();
  await fsp.rm(DIRECTORIO_PORTADAS, { recursive: true, force: true });
  await fsp.mkdir(DIRECTORIO_PORTADAS, { recursive: true });
});

after(async () => {
  await cerrarBase();
  await poolApp.end();
  await fsp.rm(DIRECTORIO_PORTADAS, { recursive: true, force: true });
});

async function crearSesion({ rol = 'user' } = {}) {
  const email = emailUnico('portada');
  const usuario = await crearUsuario({ email, role: rol, name: 'Lectora de portadas' });
  const cliente = crearCliente(app);
  const login = await cliente.iniciarSesion(email, passwordPorDefecto);
  assert.equal(login.status, 200, `no se pudo iniciar sesión como ${email}`);
  return { cliente, usuario };
}

async function crearLibro(cliente, titulo = 'Dune') {
  const respuesta = await cliente.post('/api/books', { title: titulo, author: 'Frank Herbert' });
  assert.equal(respuesta.status, 201, JSON.stringify(respuesta.body));
  return respuesta.body.book;
}

function rutaArchivo(usuarioId, libroId, extension) {
  return path.join(DIRECTORIO_PORTADAS, String(usuarioId), `${libroId}.${extension}`);
}

test('subir, servir, reemplazar y borrar una portada respetando al dueño', { skip }, async () => {
  const { cliente, usuario } = await crearSesion();
  const { cliente: ajeno } = await crearSesion();
  const libro = await crearLibro(cliente);

  // Subida PNG por cuerpo binario.
  const subida = await cliente.agente
    .post(`/api/books/${libro.id}/cover`)
    .set('Content-Type', 'image/png')
    .send(PNG);

  assert.equal(subida.status, 200, JSON.stringify(subida.body));
  assert.equal(subida.body.cover.url, `/api/books/${libro.id}/cover`);
  assert.equal(subida.body.book.cover_url, `/api/books/${libro.id}/cover`);
  assert.equal(subida.body.book.cover_path, undefined);

  const archivoPng = rutaArchivo(usuario.id, libro.id, 'png');
  assert.equal(fs.existsSync(archivoPng), true);
  assert.deepEqual(await fsp.readFile(archivoPng), PNG);

  const { rows: guardado } = await consulta('SELECT cover_path FROM books WHERE id = $1', [libro.id]);
  assert.equal(guardado[0].cover_path, `${usuario.id}/${libro.id}.png`);

  // Servido propio con MIME, caché privada y ETag.
  const imagen = await cliente.get(`/api/books/${libro.id}/cover`);
  assert.equal(imagen.status, 200);
  assert.equal(imagen.headers['content-type'], 'image/png');
  assert.match(imagen.headers['cache-control'], /^private, max-age=0, must-revalidate$/);
  assert.match(imagen.headers.etag, /^W\//);
  assert.deepEqual(imagen.body, PNG);

  // Reemplazo por WebP: cambia la extensión y se borra el archivo anterior.
  const reemplazo = await cliente.agente
    .post(`/api/books/${libro.id}/cover`)
    .set('Content-Type', 'image/webp')
    .send(WEBP);
  assert.equal(reemplazo.status, 200);
  assert.equal(fs.existsSync(archivoPng), false);
  assert.equal(fs.existsSync(rutaArchivo(usuario.id, libro.id, 'webp')), true);

  // Aislamiento: el otro usuario no ve, no sube y no borra.
  const ajena = await ajeno.get(`/api/books/${libro.id}/cover`);
  assert.equal(ajena.status, 404);

  const subidaAjena = await ajeno.agente
    .post(`/api/books/${libro.id}/cover`)
    .set('Content-Type', 'image/png')
    .send(PNG);
  assert.equal(subidaAjena.status, 404);

  const borradoAjeno = await ajeno.delete(`/api/books/${libro.id}/cover`);
  assert.equal(borradoAjeno.status, 404);

  // Borrado propio: limpia la columna, borra el archivo y el GET pasa a 404.
  const borrado = await cliente.delete(`/api/books/${libro.id}/cover`);
  assert.equal(borrado.status, 204);
  assert.equal(fs.existsSync(rutaArchivo(usuario.id, libro.id, 'webp')), false);

  const { rows: limpio } = await consulta('SELECT cover_path FROM books WHERE id = $1', [libro.id]);
  assert.equal(limpio[0].cover_path, '');
  assert.equal((await cliente.get(`/api/books/${libro.id}/cover`)).status, 404);
  assert.equal((await cliente.delete(`/api/books/${libro.id}/cover`)).status, 204);
});

test('la API rechaza magic bytes inválidos y archivos de más de 2 MB', { skip }, async () => {
  const { cliente, usuario } = await crearSesion();
  const libro = await crearLibro(cliente);

  const invalido = await cliente.agente
    .post(`/api/books/${libro.id}/cover`)
    .set('Content-Type', 'image/png')
    .send(Buffer.from('no es una imagen'));

  assert.equal(invalido.status, 415);
  assert.match(invalido.body.error, /PNG, JPEG o WebP/);

  const enorme = await cliente.agente
    .post(`/api/books/${libro.id}/cover`)
    .set('Content-Type', 'image/png')
    .send(Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]));

  assert.equal(enorme.status, 413);
  assert.equal(fs.existsSync(path.join(DIRECTORIO_PORTADAS, String(usuario.id))), false);

  const { rows } = await consulta('SELECT cover_path FROM books WHERE id = $1', [libro.id]);
  assert.equal(rows[0].cover_path, '');
});

test('borrar el libro elimina también su archivo de portada', { skip }, async () => {
  const { cliente, usuario } = await crearSesion();
  const libro = await crearLibro(cliente);

  const subida = await cliente.agente
    .post(`/api/books/${libro.id}/cover`)
    .set('Content-Type', 'image/png')
    .send(PNG);
  assert.equal(subida.status, 200);

  const archivo = rutaArchivo(usuario.id, libro.id, 'png');
  assert.equal(fs.existsSync(archivo), true);

  const borrado = await cliente.delete(`/api/books/${libro.id}`);
  assert.equal(borrado.status, 204);
  assert.equal(fs.existsSync(archivo), false);
});
