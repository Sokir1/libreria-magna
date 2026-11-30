'use strict';

// ============================================================
// test/unit/schemaSync.test.js
// Impide que docker/initdb/01-schema.sql se desincronice de
// backend/database/database.sql.
//
// Un volumen Docker nuevo ejecuta solo el primero: si queda atrás, la
// aplicación arranca contra un esquema viejo (por ejemplo,
// users.name VARCHAR(100)) y un registro válido para zod termina en
// 400 por SQLSTATE 22001. Este test compara tablas, columnas,
// restricciones e índices sin base de datos ni red, y corre dentro de
// `npm test`.
// ============================================================

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const RAIZ = path.join(__dirname, '..', '..', '..');
const RUTA_ESQUEMA = path.join(RAIZ, 'backend', 'database', 'database.sql');
const RUTA_INITDB = path.join(RAIZ, 'docker', 'initdb', '01-schema.sql');
const RUTA_MIGRACION_WISHLIST = path.join(RAIZ, 'backend', 'database', 'migrations', '003_wishlist.sql');
const RUTA_MIGRACION_PORTADAS = path.join(RAIZ, 'backend', 'database', 'migrations', '006_portadas.sql');

const esquema = fs.readFileSync(RUTA_ESQUEMA, 'utf8');
const initdb = fs.readFileSync(RUTA_INITDB, 'utf8');
const migracionWishlist = fs.readFileSync(RUTA_MIGRACION_WISHLIST, 'utf8');
const migracionPortadas = fs.readFileSync(RUTA_MIGRACION_PORTADAS, 'utf8');

// Los comentarios se eliminan una sola vez: un comentario con un paréntesis
// desbalanceado no debe alterar el recuento de paréntesis del DDL.
const esquemaSinComentarios = quitarComentarios(esquema);
const initdbSinComentarios = quitarComentarios(initdb);

/** Elimina comentarios `--` respetando las cadenas entre comillas simples. */
function quitarComentarios(sql) {
  let resultado = '';
  let enCadena = false;

  for (let i = 0; i < sql.length; i += 1) {
    const caracter = sql[i];

    if (enCadena) {
      resultado += caracter;
      if (caracter === "'") {
        if (sql[i + 1] === "'") {
          resultado += sql[i + 1];
          i += 1;
        } else {
          enCadena = false;
        }
      }
      continue;
    }

    if (caracter === "'") {
      enCadena = true;
      resultado += caracter;
      continue;
    }

    if (caracter === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i += 1;
      resultado += '\n';
      continue;
    }

    resultado += caracter;
  }

  return resultado;
}

/** Normaliza una definición para comparar sin depender de espacios ni mayúsculas. */
function normalizar(texto) {
  return quitarComentarios(texto)
    .replace(/\s+/g, ' ')
    .replace(/\s*([(),])/g, '$1')
    .replace(/([,(])\s*/g, '$1')
    .trim()
    .toLowerCase();
}

/** Devuelve la posición del paréntesis que cierra el bloque abierto en `desde`. */
function buscarCierreParentesis(sql, desde) {
  let profundidad = 1;
  let enCadena = false;

  for (let i = desde; i < sql.length; i += 1) {
    const caracter = sql[i];

    if (enCadena) {
      if (caracter === "'") {
        if (sql[i + 1] === "'") i += 1;
        else enCadena = false;
      }
      continue;
    }

    if (caracter === "'") {
      enCadena = true;
      continue;
    }

    if (caracter === '(') {
      profundidad += 1;
    } else if (caracter === ')') {
      profundidad -= 1;
      if (profundidad === 0) return i;
    }
  }

  throw new Error('El esquema tiene un paréntesis sin cerrar');
}

/** Separa las definiciones de una tabla por comas de primer nivel. */
function partirEntradas(cuerpo) {
  const entradas = [];
  let actual = '';
  let profundidad = 0;
  let enCadena = false;

  for (let i = 0; i < cuerpo.length; i += 1) {
    const caracter = cuerpo[i];

    if (enCadena) {
      actual += caracter;
      if (caracter === "'") {
        if (cuerpo[i + 1] === "'") {
          actual += cuerpo[i + 1];
          i += 1;
        } else {
          enCadena = false;
        }
      }
      continue;
    }

    if (caracter === "'") {
      enCadena = true;
      actual += caracter;
      continue;
    }

    if (caracter === '(') {
      profundidad += 1;
      actual += caracter;
      continue;
    }

    if (caracter === ')') {
      profundidad -= 1;
      actual += caracter;
      continue;
    }

    if (caracter === ',' && profundidad === 0) {
      entradas.push(actual);
      actual = '';
      continue;
    }

    actual += caracter;
  }

  if (actual.trim() !== '') entradas.push(actual);

  return entradas;
}

/** Mapa tabla normalizada → definiciones de columnas y restricciones. */
function extraerTablas(sql) {
  const tablas = new Map();
  const patron = /CREATE TABLE IF NOT EXISTS\s+([a-z_][a-z0-9_]*)\s*\(/gi;
  let coincidencia;

  while ((coincidencia = patron.exec(sql)) !== null) {
    const nombre = coincidencia[1].toLowerCase();
    const desde = patron.lastIndex;
    const cierre = buscarCierreParentesis(sql, desde);
    const cuerpo = sql.slice(desde, cierre);

    tablas.set(nombre, partirEntradas(quitarComentarios(cuerpo)).map(normalizar).filter(Boolean));

    patron.lastIndex = cierre + 1;
  }

  return tablas;
}

/** Mapa índice normalizado → tabla, método y columnas indexadas. */
function extraerIndices(sql) {
  const indices = new Map();
  const limpio = quitarComentarios(sql);
  const patron =
    /CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+([a-z_][a-z0-9_]*)\s+ON\s+([a-z_][a-z0-9_]*)\s*(?:USING\s+([a-z]+))?\s*\(/gi;
  let coincidencia;

  while ((coincidencia = patron.exec(limpio)) !== null) {
    const nombre = coincidencia[1].toLowerCase();
    const desde = patron.lastIndex;
    const cierre = buscarCierreParentesis(limpio, desde);
    const columnas = normalizar(limpio.slice(desde, cierre));

    indices.set(nombre, {
      tabla: coincidencia[2].toLowerCase(),
      metodo: (coincidencia[3] || 'btree').toLowerCase(),
      columnas,
    });
  }

  return indices;
}

/** Objeto ordenado por clave para que las diferencias se lean mejor. */
function comoObjeto(mapa) {
  return Object.fromEntries([...mapa.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

/** Contrato mínimo del esquema v3: lo que la API necesita para funcionar. */
const CONTRATO_V3 = {
  users: [
    'id serial primary key',
    'name varchar(120) not null',
    'email varchar(254) not null unique',
    "role varchar(20) not null default 'user'",
    "constraint users_role_check check(role in('user','admin','visitante'))",
    'constraint users_email_lowercase_check check(email = lower(email))',
  ],
  books: [
    'id serial primary key',
    'user_id integer not null references users(id) on delete cascade',
    'title varchar(300) not null',
    "genre varchar(100) not null default 'general'",
    "status varchar(30) not null default 'por_leer'",
    'rating integer not null default 0',
    "constraint books_status_check check(status in('por_leer','leyendo','leido','abandonado'))",
    'constraint books_rating_check check(rating between 0 and 5)',
    'constraint books_title_length_check check(char_length(title) between 1 and 300 and char_length(btrim(title)) > 0)',
  ],
  audit_logs: [
    'id bigserial primary key',
    'actor_user_id integer references users(id) on delete set null',
    'action varchar(64) not null',
    'target_type varchar(40)',
    'target_id integer',
    'metadata jsonb',
    'ip_address varchar(45)',
    'created_at timestamp not null default current_timestamp',
  ],
  session: [
    'sid varchar not null',
    'sess json not null',
    'expire timestamp(6) not null',
    'constraint session_pkey primary key(sid)',
  ],
  wishlist_items: [
    'id serial primary key',
    'user_id integer not null references users(id) on delete cascade',
    'title varchar(300) not null',
    "author varchar(255) not null default ''",
    'genre varchar(100)',
    'priority integer not null default 3',
    'price numeric(10,2)',
    "notes text not null default ''",
    'book_id integer references books(id) on delete set null',
    'created_at timestamp not null default current_timestamp',
    'bought_at timestamp',
    'constraint wishlist_items_priority_check check(priority between 1 and 5)',
    'constraint wishlist_items_price_check check(price is null or price >= 0)',
    'constraint wishlist_items_title_length_check check(char_length(title) between 1 and 300 and char_length(btrim(title)) > 0)',
  ],
};

/** Contrato de los préstamos: tabla e índices que usa loanService. */
const CONTRATO_PRESTAMOS = {
  loans: [
    'id serial primary key',
    'user_id integer not null references users(id) on delete cascade',
    'book_id integer not null references books(id) on delete cascade',
    'loaned_to varchar(120) not null',
    'loaned_at timestamp not null default current_timestamp',
    'due_date date not null',
    'returned_at timestamp',
    "notes text not null default ''",
    'constraint loans_loaned_to_length_check check(char_length(loaned_to) between 1 and 120 and char_length(btrim(loaned_to)) > 0)',
  ],
};

/** Índices que sostienen el listado, la búsqueda, la auditoría y las sesiones. */
const INDICES_REQUERIDOS = {
  idx_books_user_updated: 'books',
  idx_books_user_status: 'books',
  idx_books_updated_at: 'books',
  idx_books_title_lower: 'books',
  idx_books_author_lower: 'books',
  idx_books_title_trgm: 'books',
  idx_books_author_trgm: 'books',
  idx_loans_user_loaned: 'loans',
  idx_loans_book_loaned: 'loans',
  idx_loans_user_returned_due: 'loans',
  idx_audit_logs_actor_created: 'audit_logs',
  idx_audit_logs_action_created: 'audit_logs',
  idx_audit_logs_target: 'audit_logs',
  idx_session_expire: 'session',
  idx_wishlist_user_priority: 'wishlist_items',
  idx_wishlist_user_bought: 'wishlist_items',
};

const tablasEsquema = extraerTablas(esquemaSinComentarios);
const tablasInitdb = extraerTablas(initdbSinComentarios);
const indicesEsquema = extraerIndices(esquemaSinComentarios);
const indicesInitdb = extraerIndices(initdbSinComentarios);
const tablasMigracionWishlist = extraerTablas(quitarComentarios(migracionWishlist));
const indicesMigracionWishlist = extraerIndices(quitarComentarios(migracionWishlist));

test('initdb y database.sql declaran las mismas tablas', () => {
  const tablasDeBase = [...tablasEsquema.keys()].sort();
  const tablasDeInitdb = [...tablasInitdb.keys()].sort();

  assert.deepEqual(
    tablasDeInitdb,
    tablasDeBase,
    'docker/initdb/01-schema.sql debe declarar exactamente las mismas tablas que database.sql'
  );

  for (const requerida of [...Object.keys(CONTRATO_V3), ...Object.keys(CONTRATO_PRESTAMOS)]) {
    assert.ok(tablasDeBase.includes(requerida), `database.sql debe declarar la tabla ${requerida}`);
  }
});

test('cada tabla conserva columnas, defaults y restricciones idénticas', () => {
  assert.deepEqual(
    comoObjeto(tablasInitdb),
    comoObjeto(tablasEsquema),
    'Las definiciones de tabla de docker/initdb/01-schema.sql no coinciden con database.sql'
  );
});

test('ambos esquemas declaran los mismos índices', () => {
  assert.deepEqual(
    comoObjeto(indicesInitdb),
    comoObjeto(indicesEsquema),
    'Los índices de docker/initdb/01-schema.sql no coinciden con database.sql'
  );
});

test('la migración 003 crea la misma tabla e índices de wishlist', () => {
  assert.deepEqual(
    comoObjeto(tablasMigracionWishlist),
    { wishlist_items: tablasEsquema.get('wishlist_items') },
    'migrations/003_wishlist.sql debe declarar wishlist_items igual que database.sql'
  );

  const indicesWishlist = new Map(
    [...indicesEsquema].filter(([nombre]) => nombre.startsWith('idx_wishlist_'))
  );

  assert.deepEqual(
    comoObjeto(indicesMigracionWishlist),
    comoObjeto(indicesWishlist),
    'migrations/003_wishlist.sql debe declarar los mismos índices de wishlist que database.sql'
  );
});

test('la migración 006 declara cover_path igual que database.sql e initdb', () => {
  const definicion = "cover_path varchar(255) not null default ''";
  const migracion = normalizar(migracionPortadas);

  assert.match(
    migracion,
    /alter table books add column if not exists cover_path varchar\(255\) not null default ''/,
    'migrations/006_portadas.sql debe agregar books.cover_path de forma idempotente'
  );
  assert.ok(
    tablasEsquema.get('books').includes(definicion),
    'database.sql debe declarar books.cover_path con el mismo tipo, NOT NULL y default'
  );
  assert.ok(
    tablasInitdb.get('books').includes(definicion),
    'docker/initdb/01-schema.sql debe declarar books.cover_path con el mismo tipo, NOT NULL y default'
  );
});

test('el esquema de initdb conserva el contrato completo', () => {
  for (const [nombre, sql] of [
    ['docker/initdb/01-schema.sql', initdb],
    ['backend/database/database.sql', esquema],
  ]) {
    const tablas = extraerTablas(quitarComentarios(sql));
    const indices = extraerIndices(sql);

    for (const [tabla, definiciones] of Object.entries({
      ...CONTRATO_V3,
      ...CONTRATO_PRESTAMOS,
    })) {
      const entradas = tablas.get(tabla);
      assert.ok(entradas, `${nombre}: falta la tabla ${tabla}`);

      for (const definicion of definiciones) {
        assert.ok(entradas.includes(definicion), `${nombre}: ${tabla} sin la definición "${definicion}"`);
      }
    }

    for (const [indice, tabla] of Object.entries(INDICES_REQUERIDOS)) {
      const definicion = indices.get(indice);
      assert.ok(definicion, `${nombre}: falta el índice ${indice}`);
      assert.equal(definicion.tabla, tabla, `${nombre}: ${indice} debe apuntar a ${tabla}`);
    }
  }

  // El entrypoint de la imagen oficial ya conecta a POSTGRES_DB: una
  // directiva \c en el archivo rompería la inicialización.
  assert.doesNotMatch(initdb, /^\s*\\c\b/m, 'docker/initdb/01-schema.sql no debe contener la directiva \\c');
  assert.match(
    initdb,
    /create extension if not exists pg_trgm/i,
    'docker/initdb/01-schema.sql debe intentar habilitar pg_trgm para los índices trigram'
  );
});
