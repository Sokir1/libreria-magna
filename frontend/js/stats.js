/* ============================================================
   stats.js — Estadísticas temporales del dashboard
   Lee /api/books/stats y pinta la sección «Tu año en números»:
   terminados del año en curso vs. el anterior, páginas leídas,
   mejor género por valoración y distribución mensual.

   Se carga solo desde dashboard.html. No modifica books.js: hace
   su propia lectura del mismo endpoint, que ya incluye `temporal`.
   ============================================================ */
(function () {
  'use strict';

  const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

  function numero(valor) {
    const convertido = Number(valor);
    return Number.isFinite(convertido) ? convertido : 0;
  }

  function formatearEntero(valor) {
    return numero(valor).toLocaleString('es-CL');
  }

  function formatearRating(valor) {
    const promedio = numero(valor);
    return promedio.toLocaleString('es-CL', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
  }

  function texto(valor, alternativo = '') {
    const limpio = String(valor ?? '').trim();
    return limpio || alternativo;
  }

  function textoDelta(delta) {
    const diferencia = numero(delta);
    if (diferencia > 0) return `+${formatearEntero(diferencia)} respecto al año anterior`;
    if (diferencia < 0) return `${formatearEntero(diferencia)} respecto al año anterior`;
    return 'Igual que el año anterior';
  }

  function textoRacha(dias) {
    const racha = numero(dias);
    if (racha <= 0) return 'Sin racha activa: sumá una lectura hoy para empezarla.';
    if (racha === 1) return 'Racha actual: 1 día con actividad.';
    return `Racha actual: ${formatearEntero(racha)} días seguidos con actividad.`;
  }

  function listaHTML(contenedor, filas, etiqueta, valor) {
    if (!contenedor) return;
    if (!filas.length) {
      contenedor.innerHTML = '';
      return;
    }
    contenedor.innerHTML = filas
      .map(
        (fila) =>
          '<li class="temporal-anios__fila">' +
          `<span class="temporal-anios__etiqueta">${ui.escapeHTML(etiqueta(fila))}</span>` +
          `<span class="temporal-anios__valor">${ui.escapeHTML(valor(fila))}</span>` +
          '</li>'
      )
      .join('');
  }

  function barrasMesesHTML(porMes) {
    const conteo = new Map();
    for (const fila of porMes) {
      const mes = numero(fila?.month);
      if (mes >= 1 && mes <= 12) conteo.set(mes, numero(fila?.count));
    }

    const items = MESES.map((nombre, indice) => ({
      etiqueta: nombre,
      valor: conteo.get(indice + 1) || 0,
    }));
    if (!items.some((item) => item.valor > 0)) {
      return '<p class="grafico-barras__vacio">Todavía no hay libros terminados este año.</p>';
    }

    const maximo = Math.max(1, ...items.map((item) => item.valor));
    return (
      '<ul class="grafico-barras__lista">' +
      items
        .map(
          (item) =>
            '<li class="grafico-barras__fila">' +
            `<span class="grafico-barras__etiqueta">${item.etiqueta}</span>` +
            '<span class="grafico-barras__pista" aria-hidden="true">' +
            `<span class="grafico-barras__relleno grafico-barras__relleno--exito" style="--valor: ${((item.valor / maximo) * 100).toFixed(1)}%"></span>` +
            '</span>' +
            `<span class="grafico-barras__valor">${formatearEntero(item.valor)}</span>` +
            '</li>'
        )
        .join('') +
      '</ul>'
    );
  }

  function render(stats) {
    const temporal = stats.temporal || {};
    const comparacion = temporal.yearComparison || {};
    const anio = numero(temporal.currentYear) || new Date().getFullYear();
    const anioAnterior = numero(temporal.previousYear) || anio - 1;
    const esteAnio = numero(comparacion.completedThisYear);
    const anterior = numero(comparacion.completedLastYear);
    const delta = Number.isFinite(Number(comparacion.delta))
      ? Number(comparacion.delta)
      : esteAnio - anterior;

    const el = (id) => document.getElementById(id);

    const actual = el('stats-year-current');
    const previo = el('stats-year-previous');
    if (actual) actual.textContent = formatearEntero(esteAnio);
    if (previo) previo.textContent = formatearEntero(anterior);
    const actualLabel = el('stats-year-current-label');
    const previoLabel = el('stats-year-previous-label');
    if (actualLabel) actualLabel.textContent = String(anio);
    if (previoLabel) previoLabel.textContent = String(anioAnterior);
    const deltaEl = el('stats-year-delta');
    if (deltaEl) deltaEl.textContent = textoDelta(delta);

    const paginas = temporal.pagesRead || {};
    const totalEl = el('stats-pages-total');
    if (totalEl) totalEl.textContent = formatearEntero(paginas.total);
    const anioPaginasEl = el('stats-pages-year');
    if (anioPaginasEl) {
      anioPaginasEl.textContent = `${formatearEntero(paginas.thisYear)} páginas leídas en ${anio} (${formatearEntero(paginas.lastYear)} en ${anioAnterior}).`;
    }

    listaHTML(
      el('stats-years'),
      Array.isArray(temporal.completedByYear) ? temporal.completedByYear : [],
      (fila) => String(numero(fila.year)),
      (fila) => `${formatearEntero(fila.count)} ${numero(fila.count) === 1 ? 'libro' : 'libros'}`
    );
    listaHTML(
      el('stats-pages-years'),
      Array.isArray(paginas.byYear) ? paginas.byYear : [],
      (fila) => String(numero(fila.year)),
      (fila) => `${formatearEntero(fila.pages)} páginas`
    );

    const generos = Array.isArray(temporal.averageRatingByGenre) ? temporal.averageRatingByGenre : [];
    const mejor = generos[0] || null;
    const generoEl = el('stats-best-genre');
    const generoDetalleEl = el('stats-best-genre-rating');
    if (generoEl) generoEl.textContent = mejor ? texto(mejor.genre, 'Sin género') : 'Sin valoraciones';
    if (generoDetalleEl) {
      generoDetalleEl.textContent = mejor
        ? `${formatearRating(mejor.averageRating)} de 5 · ${formatearEntero(mejor.count)} ${numero(mejor.count) === 1 ? 'libro' : 'libros'} valorados`
        : 'Calificá tus libros para descubrir tu mejor género.';
    }

    const mesesEl = el('stats-months');
    if (mesesEl) {
      mesesEl.innerHTML = barrasMesesHTML(
        Array.isArray(temporal.completedByMonth) ? temporal.completedByMonth : []
      );
    }

    const rachaEl = el('stats-streak');
    if (rachaEl) rachaEl.textContent = textoRacha(temporal.readingStreakDays);
  }

  function iniciar() {
    const seccion = document.getElementById('temporal-section');
    if (!seccion) return;

    api
      .get('/books/stats')
      .then((respuesta) => {
        const stats = respuesta?.stats || {};
        render(stats);
        seccion.hidden = !(Number(stats.totalBooks) > 0);
      })
      .catch(() => {
        // books.js ya muestra el error general del dashboard; acá solo se
        // deja la sección oculta para no duplicar alertas.
        seccion.hidden = true;
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciar, { once: true });
  } else {
    iniciar();
  }
})();
