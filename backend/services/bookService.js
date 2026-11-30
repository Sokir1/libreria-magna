// ============================================================
// services/bookService.js
// Lógica de negocio del CRUD de libros. Todo el SQL usa
// parámetros ($n); solo las columnas de orden salen de una lista
// blanca, nunca de la entrada del cliente.
// ============================================================
const { getPool } = require('../config/db');
const { patronContiene, normalizarPaginacion } = require('./sql');

const ESCAPE_LIKE = "ESCAPE '\\'";

// Lista blanca de columnas de orden. La clave es el valor aceptado
// por la API y el valor es el identificador SQL permitido.
const COLUMNAS_ORDEN = Object.freeze({
  updated_at: 'b.updated_at',
  title: 'b.title',
  author: 'b.author',
  rating: 'b.rating',
});

// Columnas y orden del CSV de exportación. El orden es parte del contrato
// público de la descarga y de las pruebas de fórmulas.
const COLUMNAS_EXPORTACION = Object.freeze([
  'id',
  'title',
  'author',
  'genre',
  'status',
  'rating',
  'notes',
  'cover_url',
  'created_at',
  'updated_at',
]);

// Prefijos que una hoja de cálculo puede interpretar como fórmula. Al
// exportar se antepone un apóstrofo para neutralizarlos (CSV injection).
const PREFIJOS_FORMULA = Object.freeze(['=', '+', '-', '@', '\t', '\r']);

const INSERT_LIBRO_SQL = `INSERT INTO books (
      title, author, genre, status, rating, notes, cover_url,
      pages_total, pages_read, started_at, finished_at, user_id
    )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING *`;

// Fechas DATE: pg puede devolver Date (medianoche local) o string. La
// API siempre expone AAAA-MM-DD para que el día no se corra con la zona
// horaria ni con JSON.stringify. pg-mem entrega medianoche UTC; el
// driver real de PostgreSQL entrega medianoche local, así que se usa el
// componente que corresponda para no desplazar el día.
function fechaISO(fecha) {
  if (fecha === null || fecha === undefined) return null;
  if (fecha instanceof Date) {
    if (Number.isNaN(fecha.getTime())) return null;

    const medianocheUTC =
      fecha.getUTCHours() === 0 &&
      fecha.getUTCMinutes() === 0 &&
      fecha.getUTCSeconds() === 0 &&
      fecha.getUTCMilliseconds() === 0;
    if (medianocheUTC) return fecha.toISOString().slice(0, 10);

    const anio = fecha.getFullYear();
    const mes = String(fecha.getMonth() + 1).padStart(2, '0');
    const dia = String(fecha.getDate()).padStart(2, '0');
    return `${anio}-${mes}-${dia}`;
  }
  const texto = String(fecha);
  return /^\d{4}-\d{2}-\d{2}/.test(texto) ? texto.slice(0, 10) : texto;
}

/**
 * Porcentaje entero de avance (0–100). Devuelve null si el libro no
 * declara páginas totales, porque no hay denominador con el que
 * calcularlo. Es un campo derivado: no se guarda en la base.
 */
function calcularProgreso(pagesRead, pagesTotal) {
  const total = Number(pagesTotal);
  if (!Number.isFinite(total) || total <= 0) return null;

  const leidas = Number(pagesRead);
  const acotadas = Number.isFinite(leidas) ? Math.min(Math.max(leidas, 0), total) : 0;
  return Math.round((acotadas / total) * 100);
}

/** Agrega a una fila de books el porcentaje calculado y fechas ISO. */
function conProgreso(fila) {
  if (!fila) return fila;
  return {
    ...fila,
    started_at: fechaISO(fila.started_at),
    finished_at: fechaISO(fila.finished_at),
    progress_percent: calcularProgreso(fila.pages_read, fila.pages_total),
  };
}

function construirFiltros({ userId, q, status }) {
  const condiciones = [];
  const valores = [];

  if (userId !== null && userId !== undefined) {
    valores.push(userId);
    condiciones.push(`b.user_id = $${valores.length}`);
  }
  if (status) {
    valores.push(status);
    condiciones.push(`b.status = $${valores.length}`);
  }
  if (q && q.trim() !== '') {
    valores.push(patronContiene(q.trim()));
    condiciones.push(
      `(b.title ILIKE $${valores.length} ${ESCAPE_LIKE} OR b.author ILIKE $${valores.length} ${ESCAPE_LIKE})`
    );
  }

  return {
    valores,
    where: condiciones.length > 0 ? `WHERE ${condiciones.join(' AND ')}` : '',
  };
}

/**
 * Lista libros paginados. `userId = null` significa "todos" y solo se
 * usa desde el controlador cuando la sesión es de administrador.
 * La paginación es siempre obligatoria: el modo sin límites de ?all=true
 * quedó en desuso porque no escala con catálogos grandes.
 */
async function getBooks({
  userId = null,
  page = 1,
  limit = 20,
  q,
  status,
  sort = 'updated_at',
  order = 'desc',
} = {}) {
  const { pagina, tamano, offset } = normalizarPaginacion({ page, limit });
  const { valores, where } = construirFiltros({ userId, q, status });

  const columna =
    Object.prototype.hasOwnProperty.call(COLUMNAS_ORDEN, sort) && COLUMNAS_ORDEN[sort]
      ? COLUMNAS_ORDEN[sort]
      : COLUMNAS_ORDEN.updated_at;
  const direccion = order === 'asc' ? 'ASC' : 'DESC';

  const totalResultado = await getPool().query(
    `SELECT COUNT(*)::int AS total FROM books b ${where}`,
    valores
  );

  const filasResultado = await getPool().query(
    `SELECT b.*, u.name AS owner_name
       FROM books b
       JOIN users u ON u.id = b.user_id
       ${where}
      ORDER BY ${columna} ${direccion}, b.id ${direccion}
      LIMIT $${valores.length + 1} OFFSET $${valores.length + 2}`,
    [...valores, tamano, offset]
  );

  return {
    rows: filasResultado.rows.map(conProgreso),
    total: totalResultado.rows[0].total,
    page: pagina,
    limit: tamano,
  };
}

/**
 * Devuelve el libro solo si existe y pertenece al usuario o si quien
 * consulta es administrador. Un null se traduce a 404 en el controlador.
 */
async function getBookById(id, { userId = null, isAdmin = false } = {}) {
  const resultado = await getPool().query(
    `SELECT b.*, u.name AS owner_name
       FROM books b
       JOIN users u ON u.id = b.user_id
      WHERE b.id = $1 AND ($2::boolean OR b.user_id = $3::integer)`,
    [id, Boolean(isAdmin), userId]
  );
  return conProgreso(resultado.rows[0] || null);
}

/** Parámetros del INSERT compartidos por el alta y la importación masiva. */
function parametrosLibro(libro, userId) {
  return [
    libro.title,
    libro.author,
    libro.genre ?? 'General',
    libro.status ?? 'por_leer',
    libro.rating ?? 0,
    libro.notes ?? '',
    libro.cover_url ?? '',
    libro.pages_total ?? null,
    libro.pages_read ?? 0,
    libro.started_at ?? null,
    libro.finished_at ?? null,
    userId,
  ];
}

/** Ejecuta el INSERT con cualquier cliente con `.query` (pool o transacción). */
async function insertarLibro(cliente, libro, userId) {
  const resultado = await cliente.query(INSERT_LIBRO_SQL, parametrosLibro(libro, userId));
  return resultado.rows[0];
}

async function createBook(libro) {
  const { userId, ...datos } = libro;
  return conProgreso(await insertarLibro(getPool(), datos, userId));
}

/**
 * Actualiza solo los campos enviados. La condición de propiedad va en
 * el mismo UPDATE, así no hay ventana entre comprobar y escribir.
 */
async function updateBook(id, { userId = null, isAdmin = false, datos = {} } = {}) {
  const asignaciones = [];
  const valores = [];

  for (const campo of [
    'title',
    'author',
    'genre',
    'status',
    'rating',
    'notes',
    'cover_url',
    'pages_total',
    'pages_read',
    'started_at',
    'finished_at',
  ]) {
    if (datos[campo] !== undefined) {
      valores.push(datos[campo]);
      asignaciones.push(`${campo} = $${valores.length}`);
    }
  }
  if (asignaciones.length === 0) return null;

  valores.push(id);
  const indiceId = valores.length;
  valores.push(Boolean(isAdmin));
  const indiceAdmin = valores.length;
  valores.push(userId);
  const indiceUsuario = valores.length;

  const resultado = await getPool().query(
    `UPDATE books
        SET ${asignaciones.join(', ')}, updated_at = CURRENT_TIMESTAMP
      WHERE id = $${indiceId}
        AND ($${indiceAdmin}::boolean OR user_id = $${indiceUsuario}::integer)
      RETURNING *`,
    valores
  );
  return conProgreso(resultado.rows[0] || null);
}

/** Elimina el libro solo si es del usuario (o si es admin). null → 404. */
async function deleteBook(id, { userId = null, isAdmin = false } = {}) {
  const resultado = await getPool().query(
    `DELETE FROM books
      WHERE id = $1 AND ($2::boolean OR user_id = $3::integer)
      RETURNING id`,
    [id, Boolean(isAdmin), userId]
  );
  return resultado.rows[0] || null;
}

/** pg entrega `json`/`jsonb` ya parseado; toleramos el string por si acaso. */
function listaJSON(valor) {
  if (Array.isArray(valor)) return valor;
  if (typeof valor !== 'string') return [];
  try {
    const parseado = JSON.parse(valor);
    return Array.isArray(parseado) ? parseado : [];
  } catch {
    return [];
  }
}

/**
 * Resumen del usuario en una sola consulta: agregados FILTER, géneros más
 * leídos (top 5) y últimos libros terminados (5). Las claves nuevas son las
 * canónicas; el frontend migró desde `total`/`leidos`/`promedio_rating`.
 */
async function getStats(userId) {
  const resultado = await getPool().query(
    `SELECT
        COUNT(*)::int AS total,
        (COUNT(*) FILTER (WHERE status = 'leido'))::int AS leidos,
        (COUNT(*) FILTER (WHERE status = 'leyendo'))::int AS leyendo,
        (COUNT(*) FILTER (WHERE status = 'por_leer'))::int AS por_leer,
        (COUNT(*) FILTER (WHERE status = 'abandonado'))::int AS abandonados,
        COALESCE((AVG(rating) FILTER (WHERE rating > 0))::float, 0) AS average_rating,
        COALESCE((
          SELECT json_agg(genero)
            FROM (
              SELECT b.genre AS genre, COUNT(*)::int AS count
                FROM books b
               WHERE b.user_id = $1
               GROUP BY b.genre
               ORDER BY count DESC, b.genre ASC
               LIMIT 5
            ) AS genero
        ), '[]'::json) AS top_genres,
        COALESCE((
          SELECT json_agg(reciente)
            FROM (
              SELECT b.id, b.title, b.author, b.genre, b.rating, b.status,
                     b.cover_url, b.updated_at
                FROM books b
               WHERE b.user_id = $1 AND b.status = 'leido'
               ORDER BY b.updated_at DESC, b.id DESC
               LIMIT 5
            ) AS reciente
        ), '[]'::json) AS recent_completed
       FROM books
      WHERE user_id = $1`,
    [userId]
  );

  const fila = resultado.rows[0] || {};
  const total = Number(fila.total) || 0;
  const leidos = Number(fila.leidos) || 0;
  const leyendo = Number(fila.leyendo) || 0;
  const porLeer = Number(fila.por_leer) || 0;
  const abandonados = Number(fila.abandonados) || 0;
  const promedio = Number(fila.average_rating ?? fila.promedio_rating ?? 0);
  const averageRating = Number.isFinite(promedio) ? Number(promedio.toFixed(1)) : 0;

  return {
    totalBooks: total,
    byStatus: {
      por_leer: porLeer,
      leyendo,
      leido: leidos,
      abandonado: abandonados,
    },
    averageRating,
    topGenres: listaJSON(fila.top_genres),
    recentCompleted: listaJSON(fila.recent_completed),
  };
}

/** Libros del usuario listos para exportar, sin paginación. */
async function getBooksForExport(userId) {
  const resultado = await getPool().query(
    `SELECT ${COLUMNAS_EXPORTACION.join(', ')},
            pages_total, pages_read, started_at, finished_at
       FROM books
      WHERE user_id = $1
      ORDER BY updated_at DESC, id DESC`,
    [userId]
  );
  // El CSV conserva su cabecera histórica; el JSON suma el progreso y las
  // fechas ya normalizadas.
  return resultado.rows.map(conProgreso);
}

/**
 * Antepone un apóstrofo a los valores que una hoja de cálculo podría
 * ejecutar como fórmula. Es la mitigación estándar de CSV injection.
 */
function neutralizarFormula(valor) {
  const texto =
    valor instanceof Date ? valor.toISOString() : valor === null || valor === undefined ? '' : String(valor);
  return PREFIJOS_FORMULA.some((prefijo) => texto.startsWith(prefijo)) ? `'${texto}` : texto;
}

/** Serializa una celda CSV: neutraliza fórmulas y entrecomilla si hace falta. */
function celdaCSV(valor) {
  const texto = neutralizarFormula(valor);
  return /[",\r\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}

/** Convierte filas de libros en un CSV con cabecera estable (LF). */
function filasACSV(filas) {
  const lineas = [COLUMNAS_EXPORTACION.join(',')];
  for (const fila of filas) {
    lineas.push(COLUMNAS_EXPORTACION.map((columna) => celdaCSV(fila[columna])).join(','));
  }
  return lineas.join('\n');
}

/**
 * Inserta un lote dentro de una única transacción. Si cualquier fila falla,
 * el ROLLBACK deja la base como estaba y el error se propaga al controlador.
 */
async function importBooks(userId, libros) {
  const cliente = await getPool().connect();
  const insertados = [];

  try {
    await cliente.query('BEGIN');
    for (const libro of libros) {
      insertados.push(await insertarLibro(cliente, libro, userId));
    }
    await cliente.query('COMMIT');
    return { importedCount: insertados.length, books: insertados.map(conProgreso) };
  } catch (error) {
    try {
      await cliente.query('ROLLBACK');
    } catch {
      // Si la conexión ya no responde, el error original sigue siendo el útil.
    }
    throw error;
  } finally {
    cliente.release();
  }
}

/**
 * Compatibilidad con /api/books/search: reutiliza getBooks para no
 * duplicar SQL. La búsqueda es el mismo listado con `q`.
 */
async function searchBooks(userId, query, opciones = {}) {
  return getBooks({ ...opciones, userId, q: query });
}

module.exports = {
  getBooks,
  getBookById,
  createBook,
  updateBook,
  deleteBook,
  getStats,
  getBooksForExport,
  filasACSV,
  neutralizarFormula,
  celdaCSV,
  importBooks,
  searchBooks,
};
