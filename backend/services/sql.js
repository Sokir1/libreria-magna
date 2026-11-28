// ============================================================
// services/sql.js
// Utilidades compartidas para construir SQL parametrizado.
// ============================================================

/** Escapa los comodines de LIKE/ILIKE para que la búsqueda sea literal. */
function escaparLike(texto) {
  return String(texto).replace(/[\\%_]/g, '\\$&');
}

/** Patrón "%texto%" listo para usar con ILIKE ... ESCAPE '\'. */
function patronContiene(texto) {
  return `%${escaparLike(texto)}%`;
}

/** Normaliza page/limit y calcula el OFFSET con topes defensivos. */
function normalizarPaginacion({ page = 1, limit = 20 } = {}) {
  const pagina = Math.max(1, Number(page) || 1);
  const tamano = Math.min(100, Math.max(1, Number(limit) || 20));
  return { pagina, tamano, offset: (pagina - 1) * tamano };
}

module.exports = { escaparLike, patronContiene, normalizarPaginacion };
