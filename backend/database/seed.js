// ============================================================
// database/seed.js
// Datos demo de Librería Magna: 3 usuarios y 30 libros.
//
// Uso:
//   npm run seed
//   npm run seed -- --reset-demo
//
// El script es idempotente: no duplica usuarios ni libros si ya
// existen, y nunca modifica cuentas existentes. No imprime
// contraseñas ni hashes.
// ============================================================
require('dotenv').config();
const bcrypt = require('bcrypt');
const pool = require('../config/db');

const ADMIN_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 12;
const ADMIN_SALT_ROUNDS = 12;
const DEMO_SALT_ROUNDS = 10;
// Emails que `--reset-demo` puede borrar, junto con sus libros (CASCADE).
const DEMO_EMAIL_PATTERN = 'demo\\_%@example.com';
const USAGE = `Uso: node database/seed.js [--reset-demo]

  --reset-demo   Borra los usuarios demo_*@example.com y sus libros,
                 y vuelve a sembrar los datos de demostración.
  --help         Muestra esta ayuda.`;

const DEMO_USERS = [
  {
    key: 'lectora',
    name: 'Lucía Ferrer',
    email: 'demo_lectora@example.com',
    role: 'user',
    createdAtDaysAgo: 1300,
  },
  {
    key: 'lector',
    name: 'Mateo Salas',
    email: 'demo_lector@example.com',
    role: 'user',
    createdAtDaysAgo: 1200,
  },
];

// Títulos reales de literatura universal en español. Los géneros
// pertenecen a la lista que ofrece frontend/pages/create-item.html
// para que el formulario de edición muestre siempre una opción válida.
const DEMO_BOOKS = [
  {
    userKey: 'admin',
    title: 'Cien años de soledad',
    author: 'Gabriel García Márquez',
    genre: 'Ficción',
    status: 'leido',
    rating: 5,
    notes:
      'La saga de los Buendía sigue siendo mi novela favorita; cada relectura encuentra algo nuevo.',
    createdDaysAgo: 720,
    updatedDaysAgo: 700,
  },
  {
    userKey: 'admin',
    title: 'Don Quijote de la Mancha',
    author: 'Miguel de Cervantes',
    genre: 'Ficción',
    status: 'leyendo',
    rating: 5,
    notes:
      'Voy por la segunda parte; el humor de Cervantes sorprende más de lo que recordaba.',
    createdDaysAgo: 40,
    updatedDaysAgo: 2,
  },
  {
    userKey: 'admin',
    title: '1984',
    author: 'George Orwell',
    genre: 'Ciencia ficción',
    status: 'leido',
    rating: 5,
    notes: 'Una distopía que se vuelve más incómoda con cada año que pasa.',
    createdDaysAgo: 500,
    updatedDaysAgo: 480,
  },
  {
    userKey: 'admin',
    title: 'Ficciones',
    author: 'Jorge Luis Borges',
    genre: 'Ficción',
    status: 'leido',
    rating: 5,
    notes:
      'Cuentos que exigen atención: Borges convierte la erudición en aventura.',
    createdDaysAgo: 900,
    updatedDaysAgo: 880,
  },
  {
    userKey: 'admin',
    title: 'La sombra del viento',
    author: 'Carlos Ruiz Zafón',
    genre: 'Misterio',
    status: 'leido',
    rating: 4,
    notes: 'Atmósfera perfecta para leer de noche; el final me dejó pensando.',
    createdDaysAgo: 300,
    updatedDaysAgo: 290,
  },
  {
    userKey: 'admin',
    title: 'El nombre de la rosa',
    author: 'Umberto Eco',
    genre: 'Misterio',
    status: 'leyendo',
    rating: 4,
    notes:
      'Eco construye un laberinto de ideas; lo leo despacio para no perder detalles.',
    createdDaysAgo: 60,
    updatedDaysAgo: 3,
  },
  {
    userKey: 'admin',
    title: 'Los hermanos Karamázov',
    author: 'Fiódor Dostoievski',
    genre: 'Ficción',
    status: 'por_leer',
    rating: 0,
    notes:
      'Pendiente desde hace años; quiero leerlo sin la presión de las reseñas.',
    createdDaysAgo: 15,
    updatedDaysAgo: 15,
  },
  {
    userKey: 'admin',
    title: 'Meditaciones',
    author: 'Marco Aurelio',
    genre: 'No ficción',
    status: 'leido',
    rating: 5,
    notes:
      'Anoté varias máximas para releer cuando la semana se pone cuesta arriba.',
    createdDaysAgo: 610,
    updatedDaysAgo: 600,
  },
  {
    userKey: 'admin',
    title: 'Sapiens: De animales a dioses',
    author: 'Yuval Noah Harari',
    genre: 'Historia',
    status: 'leido',
    rating: 4,
    notes:
      'Un repaso ágil de la historia humana, ideal para conversar en el club de lectura.',
    createdDaysAgo: 250,
    updatedDaysAgo: 240,
  },
  {
    userKey: 'admin',
    title: 'Madame Bovary',
    author: 'Gustave Flaubert',
    genre: 'Ficción',
    status: 'abandonado',
    rating: 2,
    notes: 'No conecté con el ritmo; quizá lo retome en otro momento.',
    createdDaysAgo: 600,
    updatedDaysAgo: 560,
  },
  {
    userKey: 'lectora',
    title: 'El amor en los tiempos del cólera',
    author: 'Gabriel García Márquez',
    genre: 'Romance',
    status: 'leido',
    rating: 4,
    notes:
      'El retrato del amor que envejece me pareció luminoso y cruel a la vez.',
    createdDaysAgo: 400,
    updatedDaysAgo: 380,
  },
  {
    userKey: 'lectora',
    title: 'La casa de los espíritus',
    author: 'Isabel Allende',
    genre: 'Ficción',
    status: 'leido',
    rating: 5,
    notes:
      'Las mujeres de la familia Trueba sostienen la novela; me atrapó desde el inicio.',
    createdDaysAgo: 650,
    updatedDaysAgo: 620,
  },
  {
    userKey: 'lectora',
    title: 'Rayuela',
    author: 'Julio Cortázar',
    genre: 'Ficción',
    status: 'por_leer',
    rating: 0,
    notes:
      'Me lo recomendaron tres personas distintas; lo dejo para las vacaciones.',
    createdDaysAgo: 10,
    updatedDaysAgo: 10,
  },
  {
    userKey: 'lectora',
    title: 'Como agua para chocolate',
    author: 'Laura Esquivel',
    genre: 'Romance',
    status: 'leido',
    rating: 3,
    notes:
      'Recetas, amores y secretos familiares: una lectura cálida para el invierno.',
    createdDaysAgo: 210,
    updatedDaysAgo: 200,
  },
  {
    userKey: 'lectora',
    title: 'Orgullo y prejuicio',
    author: 'Jane Austen',
    genre: 'Romance',
    status: 'leido',
    rating: 4,
    notes:
      'Austen disecciona el matrimonio con ironía y una precisión que no envejece.',
    createdDaysAgo: 800,
    updatedDaysAgo: 780,
  },
  {
    userKey: 'lectora',
    title: 'Ana Karenina',
    author: 'León Tolstói',
    genre: 'Romance',
    status: 'leyendo',
    rating: 4,
    notes:
      'Voy por la mitad; Tolstói hace que cualquier domingo parezca una tragedia.',
    createdDaysAgo: 45,
    updatedDaysAgo: 1,
  },
  {
    userKey: 'lectora',
    title: 'El retrato de Dorian Gray',
    author: 'Oscar Wilde',
    genre: 'Ficción',
    status: 'leido',
    rating: 5,
    notes: 'La mejor novela sobre la vanidad que he leído.',
    createdDaysAgo: 330,
    updatedDaysAgo: 320,
  },
  {
    userKey: 'lectora',
    title: 'Veinte poemas de amor y una canción desesperada',
    author: 'Pablo Neruda',
    genre: 'Poesía',
    status: 'leido',
    rating: 4,
    notes:
      'Poemas que se leen en voz alta; algunos versos ya son parte de mi rutina.',
    createdDaysAgo: 950,
    updatedDaysAgo: 940,
  },
  {
    userKey: 'lectora',
    title: 'Un mundo feliz',
    author: 'Aldous Huxley',
    genre: 'Ciencia ficción',
    status: 'abandonado',
    rating: 2,
    notes: 'La idea prometía más de lo que disfruté; lo dejé sin culpa.',
    createdDaysAgo: 520,
    updatedDaysAgo: 500,
  },
  {
    userKey: 'lectora',
    title: 'La ciudad y los perros',
    author: 'Mario Vargas Llosa',
    genre: 'Ficción',
    status: 'por_leer',
    rating: 0,
    notes:
      'Vargas Llosa retrata un colegio que duele; lo tengo en la pila de pendientes.',
    createdDaysAgo: 7,
    updatedDaysAgo: 7,
  },
  {
    userKey: 'lector',
    title: 'Pedro Páramo',
    author: 'Juan Rulfo',
    genre: 'Ficción',
    status: 'leido',
    rating: 5,
    notes: 'Rulfo deja silencios que pesan más que cualquier descripción.',
    createdDaysAgo: 850,
    updatedDaysAgo: 840,
  },
  {
    userKey: 'lector',
    title: 'Crónica de una muerte anunciada',
    author: 'Gabriel García Márquez',
    genre: 'Ficción',
    status: 'leido',
    rating: 4,
    notes:
      'El título ya lo dice todo y aun así sorprende cómo se arma la historia.',
    createdDaysAgo: 370,
    updatedDaysAgo: 360,
  },
  {
    userKey: 'lector',
    title: 'El túnel',
    author: 'Ernesto Sabato',
    genre: 'Ficción',
    status: 'leido',
    rating: 4,
    notes: 'Una obsesión contada con una economía admirable.',
    createdDaysAgo: 430,
    updatedDaysAgo: 420,
  },
  {
    userKey: 'lector',
    title: 'Crimen y castigo',
    author: 'Fiódor Dostoievski',
    genre: 'Ficción',
    status: 'leyendo',
    rating: 5,
    notes:
      'Dostoievski me tiene atrapado; el monólogo de Raskólnikov es brutal.',
    createdDaysAgo: 90,
    updatedDaysAgo: 4,
  },
  {
    userKey: 'lector',
    title: 'Guerra y paz',
    author: 'León Tolstói',
    genre: 'Ficción',
    status: 'abandonado',
    rating: 3,
    notes:
      'Demasiados personajes para mi momento; quizá vuelva con una guía de lectura.',
    createdDaysAgo: 700,
    updatedDaysAgo: 650,
  },
  {
    userKey: 'lector',
    title: 'Los miserables',
    author: 'Victor Hugo',
    genre: 'Ficción',
    status: 'por_leer',
    rating: 0,
    notes: 'Quiero leer la edición anotada; lo dejo para un proyecto largo.',
    createdDaysAgo: 20,
    updatedDaysAgo: 20,
  },
  {
    userKey: 'lector',
    title: 'El conde de Montecristo',
    author: 'Alexandre Dumas',
    genre: 'Ficción',
    status: 'leido',
    rating: 5,
    notes: 'La venganza perfecta: no quería que terminara.',
    createdDaysAgo: 1200,
    updatedDaysAgo: 1180,
  },
  {
    userKey: 'lector',
    title: 'Drácula',
    author: 'Bram Stoker',
    genre: 'Terror',
    status: 'leido',
    rating: 4,
    notes: 'Más atmosférico que terrorífico; me gustó más de lo esperado.',
    createdDaysAgo: 280,
    updatedDaysAgo: 270,
  },
  {
    userKey: 'lector',
    title: 'El principito',
    author: 'Antoine de Saint-Exupéry',
    genre: 'Fantasía',
    status: 'leido',
    rating: 5,
    notes: 'Lo leí en una tarde y me dejó una sensación extraña y bonita.',
    createdDaysAgo: 65,
    updatedDaysAgo: 60,
  },
  {
    userKey: 'lector',
    title: 'Dune',
    author: 'Frank Herbert',
    genre: 'Ciencia ficción',
    status: 'por_leer',
    rating: 0,
    notes:
      'Ciencia ficción clásica pendiente; todo el mundo dice que es imprescindible.',
    createdDaysAgo: 5,
    updatedDaysAgo: 5,
  },
];

function parseBoolean(value, fallback) {
  if (value === undefined || value.trim() === '') return fallback;
  const normalized = value.trim().toLowerCase();
  if (['true', '1', 'yes', 'si', 'sí', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'off'].includes(normalized)) return false;
  throw new Error('SEED_DEMO_USERS debe ser true o false.');
}

function daysAgo(days) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

function loadConfig() {
  const adminEmail = normalizeEmail(process.env.SEED_ADMIN_EMAIL || '');
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || '';

  if (!ADMIN_EMAIL_REGEX.test(adminEmail)) {
    throw new Error('Configurá SEED_ADMIN_EMAIL con un correo válido.');
  }
  if (adminPassword.length < MIN_PASSWORD_LENGTH) {
    throw new Error(
      `Configurá SEED_ADMIN_PASSWORD con al menos ${MIN_PASSWORD_LENGTH} caracteres.`,
    );
  }

  const demoUsersEnabled = parseBoolean(process.env.SEED_DEMO_USERS, true);
  let demoPassword = adminPassword;
  if (demoUsersEnabled && process.env.SEED_DEMO_PASSWORD) {
    demoPassword = process.env.SEED_DEMO_PASSWORD;
    if (demoPassword.length < MIN_PASSWORD_LENGTH) {
      throw new Error(
        `SEED_DEMO_PASSWORD debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`,
      );
    }
  }

  return { adminEmail, adminPassword, demoUsersEnabled, demoPassword };
}

async function ensureUser(
  client,
  { name, email, password, role, createdAt },
  rounds,
) {
  const existing = await client.query('SELECT id FROM users WHERE email = $1', [
    email,
  ]);
  if (existing.rowCount > 0) {
    return { id: existing.rows[0].id, created: false };
  }

  const hash = await bcrypt.hash(password, rounds);
  const inserted = await client.query(
    `INSERT INTO users (name, email, password, role, created_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (email) DO NOTHING
     RETURNING id`,
    [name, email, hash, role, createdAt],
  );

  if (inserted.rowCount > 0) {
    return { id: inserted.rows[0].id, created: true };
  }

  const raced = await client.query('SELECT id FROM users WHERE email = $1', [
    email,
  ]);
  if (raced.rowCount === 0) {
    throw new Error(`No se pudo crear ni encontrar el usuario ${email}.`);
  }
  return { id: raced.rows[0].id, created: false };
}

async function ensureBook(client, userId, book) {
  const inserted = await client.query(
    `INSERT INTO books
       (user_id, title, author, genre, status, rating, notes, cover_url, created_at, updated_at)
     SELECT
       $1::integer,
       $2::varchar(300),
       $3::varchar(255),
       $4::varchar(100),
       $5::varchar(30),
       $6::integer,
       $7::text,
       '',
       $8::timestamp,
       $9::timestamp
     WHERE NOT EXISTS (
       SELECT 1 FROM books
       WHERE user_id = $1::integer
         AND title = $2::varchar(300)
         AND author = $3::varchar(255)
     )`,
    [
      userId,
      book.title,
      book.author,
      book.genre,
      book.status,
      book.rating,
      book.notes,
      daysAgo(book.createdDaysAgo),
      daysAgo(book.updatedDaysAgo),
    ],
  );
  return inserted.rowCount === 1;
}

async function resetDemo(client) {
  const books = await client.query(
    `SELECT COUNT(*)::int AS total
     FROM books
     WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)`,
    [DEMO_EMAIL_PATTERN],
  );
  const deleted = await client.query(
    'DELETE FROM users WHERE email LIKE $1 RETURNING id',
    [DEMO_EMAIL_PATTERN],
  );
  return { users: deleted.rowCount, books: books.rows[0].total };
}

function printSummary({
  config,
  reset,
  createdUsers,
  existingUsers,
  insertedBooks,
  existingBooks,
}) {
  if (reset) {
    console.log(
      `Reset demo: ${reset.users} usuario(s) y ${reset.books} libro(s) eliminados.`,
    );
  }

  console.log('Semilla completada.');
  console.log(
    `  Usuarios: ${createdUsers + existingUsers} (creados: ${createdUsers}, ya existentes: ${existingUsers})`,
  );
  console.log(`    admin   ${config.adminEmail}`);
  if (config.demoUsersEnabled) {
    for (const user of DEMO_USERS) {
      console.log(`    ${user.key.padEnd(7)} ${user.email}`);
    }
  } else {
    console.log(
      '  Modo demo desactivado (SEED_DEMO_USERS=false): solo se creó el administrador.',
    );
  }
  console.log(
    `  Libros: ${insertedBooks + existingBooks} (nuevos: ${insertedBooks}, ya existentes: ${existingBooks})`,
  );
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(USAGE);
    return;
  }

  const unknown = args.filter(
    (arg) => !['--reset-demo', '--help', '-h'].includes(arg),
  );
  if (unknown.length > 0) {
    throw new Error(
      `Argumento no reconocido: ${unknown.join(', ')}.\n${USAGE}`,
    );
  }

  const config = loadConfig();
  const client = await pool.connect();
  let reset = null;
  let createdUsers = 0;
  let existingUsers = 0;
  let insertedBooks = 0;
  let existingBooks = 0;

  try {
    await client.query('BEGIN');

    if (args.includes('--reset-demo')) {
      reset = await resetDemo(client);
    }

    const admin = await ensureUser(
      client,
      {
        name: 'Administrador',
        email: config.adminEmail,
        password: config.adminPassword,
        role: 'admin',
        createdAt: daysAgo(1500),
      },
      ADMIN_SALT_ROUNDS,
    );
    const userIds = { admin: admin.id };
    if (admin.created) createdUsers += 1;
    else existingUsers += 1;

    if (config.demoUsersEnabled) {
      for (const user of DEMO_USERS) {
        const ensured = await ensureUser(
          client,
          {
            name: user.name,
            email: user.email,
            password: config.demoPassword,
            role: user.role,
            createdAt: daysAgo(user.createdAtDaysAgo),
          },
          DEMO_SALT_ROUNDS,
        );
        userIds[user.key] = ensured.id;
        if (ensured.created) createdUsers += 1;
        else existingUsers += 1;
      }

      for (const book of DEMO_BOOKS) {
        const inserted = await ensureBook(client, userIds[book.userKey], book);
        if (inserted) insertedBooks += 1;
        else existingBooks += 1;
      }
    }

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  printSummary({
    config,
    reset,
    createdUsers,
    existingUsers,
    insertedBooks,
    existingBooks,
  });
}

main()
  .catch((error) => {
    console.error(`Error al sembrar: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
