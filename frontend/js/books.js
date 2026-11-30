/* ============================================================
   books.js — Dashboard, catálogo y formularios de libros
   Estados de carga, búsqueda cancelable, filtros, paginación,
   confirmaciones y vista previa de portada.
   ============================================================ */
(function () {
  'use strict';

  const TAMANOS_PAGINA = [6, 8, 12];
  const TAMANO_POR_DEFECTO = 8;
  const ESTADOS = new Set(['por_leer', 'leyendo', 'leido', 'abandonado']);
  // Límites de backend/schemas/books.js: el formulario no debe aceptar nada
  // que el backend vaya a rechazar con 400.
  const LONGITUDES_MAXIMAS = Object.freeze({ title: 300, author: 200, notes: 2000 });
  // Debe coincidir con services/coverService.js (TAMANO_MAXIMO y TIPOS).
  const PORTADA_MAX_BYTES = 2 * 1024 * 1024;
  const TIPOS_PORTADA = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
  const EXTENSION_PORTADA = /\.(png|jpe?g|webp)$/i;

  function tamanoPaginaPreferido() {
    try {
      const valor = Number(localStorage.getItem('librosPorPagina'));
      if (TAMANOS_PAGINA.includes(valor)) return valor;
    } catch {
      /* Sin almacenamiento: se usa el tamaño por defecto. */
    }
    return TAMANO_POR_DEFECTO;
  }

  function texto(valor, alternativo = '') {
    const limpio = String(valor ?? '').trim();
    return limpio || alternativo;
  }

  function recortar(valor, maximo) {
    const limpio = String(valor ?? '').trim();
    if (limpio.length <= maximo) return limpio;
    return `${limpio.slice(0, maximo).trimEnd()}…`;
  }

  function esAbortado(error, controlador) {
    return error?.name === 'AbortError' || controlador?.signal?.aborted === true;
  }

  /* ---------- Préstamos ---------- */
  const ETIQUETAS_PRESTAMO = Object.freeze({
    active: 'En préstamo',
    overdue: 'Vencido',
    returned: 'Devuelto',
  });

  function estadoPrestamo(prestamo) {
    if (prestamo?.state === 'overdue' || prestamo?.state === 'returned') return prestamo.state;
    return 'active';
  }

  function fechaPrestamo(valor) {
    if (!valor) return '—';
    const soloFecha = String(valor).slice(0, 10);
    return ui.formatearFecha(`${soloFecha}T00:00:00`);
  }

  function prestamoBadgeHTML(prestamo) {
    if (!prestamo) return '';
    const estado = estadoPrestamo(prestamo);
    const persona = texto(prestamo.loaned_to, 'sin nombre');
    const detalle =
      estado === 'returned'
        ? `Devuelto el ${fechaPrestamo(prestamo.returned_at)}`
        : `Vence el ${fechaPrestamo(prestamo.due_date)}`;

    return (
      '<p class="libro__prestamo libro__prestamo--' + estado + '">' +
      `<span class="insignia insignia--prestamo-${estado}">${ETIQUETAS_PRESTAMO[estado]}</span>` +
      `<span>${ui.escapeHTML(persona)} · ${detalle}</span>` +
      '</p>'
    );
  }

  /** Índice book_id → préstamo pendiente para pintar el badge del catálogo. */
  function mapaPrestamos(prestamos) {
    const mapa = new Map();
    for (const prestamo of prestamos) {
      if (!prestamo || prestamo.returned_at) continue;
      const clave = String(prestamo.book_id);
      if (!mapa.has(clave)) mapa.set(clave, prestamo);
    }
    return mapa;
  }

  function prestamoHTML(prestamo) {
    const estado = estadoPrestamo(prestamo);
    const id = prestamo?.id;
    const persona = texto(prestamo?.loaned_to, 'Sin nombre');
    const notas = texto(prestamo?.notes);
    const detalle =
      estado === 'returned'
        ? `Devuelto el ${fechaPrestamo(prestamo.returned_at)}`
        : `Vence el ${fechaPrestamo(prestamo.due_date)}`;
    const devolver =
      estado === 'returned' || id === undefined || id === null
        ? ''
        : `<button class="boton boton--fantasma" type="button" data-devolver="${ui.escapeHTML(id)}">Marcar devuelto</button>`;

    return (
      '<article class="prestamo prestamo--' + estado + '">' +
      '<div class="prestamo__cuerpo">' +
      `<p class="prestamo__persona">${ui.escapeHTML(persona)}</p>` +
      `<p class="prestamo__fechas">Desde el ${fechaPrestamo(prestamo.loaned_at)} · ${detalle}</p>` +
      (notas ? `<p class="prestamo__notas">${ui.escapeHTML(notas)}</p>` : '') +
      '</div>' +
      '<div class="prestamo__acciones">' +
      `<span class="insignia insignia--prestamo-${estado}">${ETIQUETAS_PRESTAMO[estado]}</span>` +
      devolver +
      '</div>' +
      '</article>'
    );
  }

  function libroCard(libro, opciones = {}) {
    const id = libro?.id;
    const titulo = texto(libro?.title, 'Libro sin título');
    const autor = texto(libro?.author, 'Autor desconocido');
    const genero = texto(libro?.genre, 'General');
    const notas = texto(libro?.notes);
    const propietario = opciones.mostrarPropietario ? texto(libro?.owner_name) : '';
    const enlace = id !== undefined && id !== null
      ? `edit-item.html?id=${encodeURIComponent(id)}`
      : 'items.html';

    const acciones = opciones.acciones
      ? (
          '<div class="libro__acciones">' +
          `<a class="boton-icono boton-icono--sobre" href="${enlace}" aria-label="Editar ${ui.escapeHTML(titulo)}" title="Editar libro">` +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true" focusable="false">' +
          '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>' +
          '</svg></a>' +
          `<button class="boton-icono boton-icono--sobre boton-icono--peligro" type="button" data-accion="eliminar" data-id="${ui.escapeHTML(id)}" aria-label="Eliminar ${ui.escapeHTML(titulo)}" title="Eliminar libro">` +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true" focusable="false">' +
          '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/>' +
          '</svg></button>' +
          '</div>'
        )
      : '';

    return (
      '<article class="libro" data-id="' + ui.escapeHTML(id) + '">' +
      main.portadaHTML(libro) +
      acciones +
      '<div class="libro__cuerpo">' +
      `<h3 class="libro__titulo"><a href="${enlace}">${ui.escapeHTML(titulo)}</a></h3>` +
      `<p class="libro__autor">${ui.escapeHTML(autor)}</p>` +
      `<p class="libro__genero">${ui.escapeHTML(genero)}</p>` +
      prestamoBadgeHTML(opciones.prestamo) +
      '<div class="libro__meta">' +
      ui.badgeEstado(libro?.status) +
      '<span class="libro__rating">' + ui.formatearRating(libro?.rating) + '</span>' +
      '</div>' +
      progresoHTML(libro) +
      (notas ? `<p class="libro__notas">“${ui.escapeHTML(recortar(notas, 90))}”</p>` : '') +
      (propietario ? `<p class="libro__propietario">${ui.escapeHTML(propietario)}</p>` : '') +
      '</div></article>'
    );
  }

  /* ============================================================
     PROGRESO DE LECTURA
     ============================================================ */
  /**
   * Porcentaje entero de avance. Debe coincidir con
   * services/bookService.js: null sin páginas totales y acotado a 100.
   */
  function calcularProgreso(pagesRead, pagesTotal) {
    const total = Number(pagesTotal);
    if (!Number.isFinite(total) || total <= 0) return null;
    const leidas = Number(pagesRead);
    const acotadas = Number.isFinite(leidas) ? Math.min(Math.max(leidas, 0), total) : 0;
    return Math.round((acotadas / total) * 100);
  }

  function porcentajeProgreso(libro) {
    const porcentaje = libro?.progress_percent;
    if (porcentaje !== null && porcentaje !== undefined) {
      const numero = Number(porcentaje);
      if (Number.isFinite(numero)) return Math.max(0, Math.min(100, Math.round(numero)));
    }
    return calcularProgreso(libro?.pages_read, libro?.pages_total);
  }

  function fechaISOValida(valor) {
    if (!valor) return true;
    const fecha = new Date(`${valor}T00:00:00.000Z`);
    return !Number.isNaN(fecha.getTime()) && fecha.toISOString().slice(0, 10) === valor;
  }

  function leerEnteroOpcional(id) {
    const campo = document.getElementById(id);
    if (!campo) return null;
    const valor = campo.value.trim();
    if (valor === '') return null;
    const numero = Number(valor);
    return Number.isFinite(numero) ? numero : NaN;
  }

  function progresoHTML(libro) {
    const porcentaje = porcentajeProgreso(libro);
    if (porcentaje === null) return '';

    const total = Number(libro?.pages_total) || 0;
    const leidas = Math.min(Number(libro?.pages_read) || 0, total);
    return (
      '<div class="libro__progreso">' +
      `<progress class="libro__progreso-barra" max="100" value="${porcentaje}" aria-label="Progreso de lectura: ${porcentaje} %">${porcentaje} %</progress>` +
      `<span class="libro__progreso-texto">${porcentaje} % · ${leidas} de ${total} páginas</span>` +
      '</div>'
    );
  }

  /* ============================================================
     DASHBOARD
     ============================================================ */
  function iniciarDashboard() {
    const statsContainer = document.getElementById('stats-container');
    if (!statsContainer) return;

    requireSession().then(async (usuario) => {
      if (!usuario) return;
      const errorEl = document.getElementById('dashboard-error');
      const graficos = document.getElementById('charts-section');

      try {
        const [respuestaStats, respuestaLibros] = await Promise.all([
          api.get('/books/stats'),
          api.get('/books'),
        ]);
        const stats = respuestaStats?.stats || {};
        const libros = main.normalizarLista(respuestaLibros);
        const byStatus = stats.byStatus || {
          por_leer: stats.por_leer,
          leyendo: stats.leyendo,
          leido: stats.leidos,
          abandonado: stats.abandonados,
        };
        const total = Number(stats.totalBooks ?? stats.total) || 0;

        document.getElementById('stat-total').textContent = String(total);
        document.getElementById('stat-leidos').textContent = String(Number(byStatus.leido) || 0);
        document.getElementById('stat-leyendo').textContent = String(Number(byStatus.leyendo) || 0);
        const promedio = Number(stats.averageRating ?? stats.promedio_rating);
        document.getElementById('stat-rating').textContent =
          Number.isFinite(promedio) && promedio > 0
            ? promedio.toLocaleString('es-CL', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
            : '—';

        renderGraficos(stats, libros);
        renderGeneros(stats.topGenres);
        renderTerminados(stats.recentCompleted);
        renderLibroDelDia(libros);
        renderRecientes(libros);
        if (graficos) graficos.hidden = total === 0;
      } catch (error) {
        ui.mostrarAlerta(errorEl, error?.message || 'No se pudo cargar tu biblioteca.');
        ui.toast(error?.message || 'No se pudo cargar tu biblioteca.', 'error');
        const recientes = document.getElementById('recent-books');
        if (recientes) {
          recientes.innerHTML = ui.emptyState({
            titulo: 'No se pudo cargar tu biblioteca',
            mensaje: 'Revisa tu conexión e intenta recargar la página.',
          });
        }
      } finally {
        ui.cargandoRegion(statsContainer, false);
      }
    });
  }

  function barrasHTML(items) {
    const maximo = Math.max(1, ...items.map((item) => Number(item.valor) || 0));
    return (
      '<ul class="grafico-barras__lista">' +
      items
        .map((item) => {
          const valor = Number(item.valor) || 0;
          const porcentaje = Math.max(0, Math.min(100, (valor / maximo) * 100));
          return (
            '<li class="grafico-barras__fila">' +
            `<span class="grafico-barras__etiqueta">${ui.escapeHTML(item.etiqueta)}</span>` +
            '<span class="grafico-barras__pista" aria-hidden="true">' +
            `<span class="grafico-barras__relleno grafico-barras__relleno--${item.variante || 'neutro'}" style="--valor: ${porcentaje.toFixed(1)}%"></span>` +
            '</span>' +
            `<span class="grafico-barras__valor">${valor}</span>` +
            '</li>'
          );
        })
        .join('') +
      '</ul>'
    );
  }

  function renderGraficos(stats, libros) {
    const estados = document.getElementById('chart-status');
    const ratings = document.getElementById('chart-rating');
    if (!estados || !ratings) return;

    const byStatus = stats.byStatus || {
      por_leer: stats.por_leer,
      leyendo: stats.leyendo,
      leido: stats.leidos,
      abandonado: stats.abandonados,
    };
    const total = Number(stats.totalBooks ?? stats.total) || 0;

    estados.innerHTML = total
      ? barrasHTML([
          { etiqueta: 'Por leer', valor: Number(byStatus.por_leer) || 0, variante: 'info' },
          { etiqueta: 'Leyendo', valor: Number(byStatus.leyendo) || 0, variante: 'advertencia' },
          { etiqueta: 'Leídos', valor: Number(byStatus.leido) || 0, variante: 'exito' },
          { etiqueta: 'Abandonados', valor: Number(byStatus.abandonado) || 0, variante: 'peligro' },
        ])
      : '<p class="grafico-barras__vacio">Aún no hay libros para graficar.</p>';

    const conteo = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    libros.forEach((libro) => {
      const valor = Math.round(Number(libro?.rating));
      if (valor >= 1 && valor <= 5) conteo[valor] += 1;
    });
    const hayCalificaciones = Object.values(conteo).some((valor) => valor > 0);

    ratings.innerHTML = hayCalificaciones
      ? barrasHTML(
          [1, 2, 3, 4, 5].map((estrellas) => ({
            etiqueta: `${estrellas} ${estrellas === 1 ? 'estrella' : 'estrellas'}`,
            valor: conteo[estrellas],
            variante: 'rating',
          }))
        )
      : '<p class="grafico-barras__vacio">Todavía no hay calificaciones registradas.</p>';
  }

  function renderGeneros(topGenres) {
    const contenedor = document.getElementById('chart-genres');
    if (!contenedor) return;

    const items = (Array.isArray(topGenres) ? topGenres : [])
      .map((genero) => ({
        etiqueta: texto(genero?.genre, 'Sin género'),
        valor: Number(genero?.count) || 0,
      }))
      .filter((item) => item.valor > 0)
      .slice(0, 5);

    contenedor.innerHTML = items.length
      ? barrasHTML(items.map((item) => ({ ...item, variante: 'rating' })))
      : '<p class="grafico-barras__vacio">Todavía no hay géneros para mostrar.</p>';
  }

  function renderTerminados(recentCompleted) {
    const contenedor = document.getElementById('recent-completed');
    if (!contenedor) return;

    const libros = Array.isArray(recentCompleted) ? recentCompleted.slice(0, 5) : [];
    if (!libros.length) {
      contenedor.innerHTML =
        '<p class="grafico-barras__vacio">Cuando marques un libro como leído, aparecerá acá.</p>';
      return;
    }

    contenedor.innerHTML =
      '<ul class="lista-terminados__items">' +
      libros
        .map((libro) => {
          const titulo = texto(libro?.title, 'Libro sin título');
          const autor = texto(libro?.author, 'Autor desconocido');
          const enlace = libro?.id
            ? `edit-item.html?id=${encodeURIComponent(libro.id)}`
            : 'items.html';
          return (
            '<li class="lista-terminados__item">' +
            `<a class="lista-terminados__titulo" href="${enlace}">${ui.escapeHTML(titulo)}</a>` +
            '<span class="lista-terminados__meta">' +
            `${ui.escapeHTML(autor)} · ${ui.formatearRating(libro?.rating, { mostrarNumero: true })} · ${ui.formatearFecha(libro?.updated_at)}` +
            '</span></li>'
          );
        })
        .join('') +
      '</ul>';
  }

  function renderLibroDelDia(libros) {
    const seccion = document.getElementById('book-of-day-section');
    const contenido = document.getElementById('book-of-day-content');
    if (!seccion || !contenido) return;

    if (!libros.length) {
      seccion.hidden = true;
      return;
    }

    const hoy = new Date();
    const semilla = hoy.getFullYear() * 372 + (hoy.getMonth() + 1) * 31 + hoy.getDate();
    const libro = libros[semilla % libros.length];
    const titulo = texto(libro.title, 'Libro sin título');
    const autor = texto(libro.author, 'Autor desconocido');
    const notas = texto(libro.notes);

    contenido.innerHTML =
      '<article class="libro-dia">' +
      main.portadaHTML(libro) +
      '<div class="libro-dia__cuerpo">' +
      '<p class="libro-dia__sobrelinea">Una lectura para hoy</p>' +
      `<h3 class="libro-dia__titulo"><a href="edit-item.html?id=${encodeURIComponent(libro.id)}">${ui.escapeHTML(titulo)}</a></h3>` +
      `<p class="libro-dia__autor">${ui.escapeHTML(autor)}</p>` +
      '<div class="libro-dia__meta">' +
      ui.badgeEstado(libro.status) +
      ui.formatearRating(libro.rating, { mostrarNumero: true }) +
      '</div>' +
      (notas ? `<p class="libro-dia__notas">“${ui.escapeHTML(recortar(notas, 220))}”</p>` : '') +
      '<a class="boton boton--fantasma boton--chico" href="edit-item.html?id=' +
      encodeURIComponent(libro.id) +
      '">Ver ficha del libro</a>' +
      '</div></article>';
    seccion.hidden = false;
  }

  function renderRecientes(libros) {
    const contenedor = document.getElementById('recent-books');
    if (!contenedor) return;
    contenedor.removeAttribute('aria-busy');
    if (!libros.length) {
      contenedor.innerHTML = ui.emptyState({
        titulo: 'Tu biblioteca está vacía',
        mensaje: 'Agrega tu primer libro para empezar a registrar lecturas, calificaciones y notas.',
        accion: { texto: 'Agregar libro', href: 'create-item.html' },
      });
      return;
    }
    contenedor.innerHTML = libros
      .slice(0, 6)
      .map((libro) => libroCard(libro))
      .join('');
  }

  /* ============================================================
     CATÁLOGO
     ============================================================ */
  function iniciarCatalogo() {
    const contenedor = document.getElementById('books-container');
    if (!contenedor) return;

    const estado = {
      libros: [],
      filtro: 'todos',
      pagina: 1,
      total: 0,
      totalPaginas: 0,
      busqueda: '',
      secuencia: 0,
      controlador: null,
      verTodos: false,
      tamano: tamanoPaginaPreferido(),
      cargando: false,
      prestamos: new Map(),
    };

    let temporizadorBusqueda = null;
    const barraEstado = document.getElementById('catalogo-contador');
    const paginacion = document.getElementById('paginacion');
    const botonAnterior = document.getElementById('pagina-anterior');
    const botonSiguiente = document.getElementById('pagina-siguiente');
    const indicador = document.getElementById('pagina-indicador');
    const entradaBusqueda = document.getElementById('search-input');
    const errorEl = document.getElementById('catalogo-error');
    const botonImprimir = document.getElementById('btn-export-pdf');

    function cancelarPeticion() {
      if (estado.controlador) {
        estado.controlador.abort();
        estado.controlador = null;
      }
      estado.secuencia += 1;
    }

    function mostrarEsqueleto() {
      contenedor.setAttribute('aria-busy', 'true');
      contenedor.innerHTML = ui.skeleton('tarjetas', estado.tamano);
      if (barraEstado) barraEstado.textContent = 'Cargando libros…';
      if (paginacion) paginacion.hidden = true;
    }

    function mostrarError(mensaje, reintentar) {
      contenedor.innerHTML = ui.emptyState({
        titulo: 'No se pudo cargar el catálogo',
        mensaje: mensaje || 'Ocurrió un error inesperado.',
        accion: reintentar ? { texto: 'Reintentar' } : null,
      });
      contenedor.removeAttribute('aria-busy');
      if (barraEstado) barraEstado.textContent = 'No se pudo cargar el catálogo.';
      if (paginacion) paginacion.hidden = true;
    }

    async function cargarLibros() {
      cancelarPeticion();
      const controlador = new AbortController();
      estado.controlador = controlador;
      const secuencia = estado.secuencia;

      ui.ocultarAlerta(errorEl);
      mostrarEsqueleto();
      estado.cargando = true;

      try {
        // La búsqueda, el filtro y la página los resuelve el servidor:
        // el catálogo ya no descarga todos los libros para filtrar en el
        // cliente. `scope=all` solo lo honra el backend para admin.
        const parametros = new URLSearchParams({
          page: String(estado.pagina),
          limit: String(estado.tamano),
        });
        if (estado.busqueda) parametros.set('search', estado.busqueda);
        if (estado.filtro !== 'todos') parametros.set('status', estado.filtro);
        if (estado.verTodos) parametros.set('scope', 'all');
        const ruta = `/books?${parametros.toString()}`;

        // Los préstamos son un complemento: si fallan, el catálogo sigue
        // funcionando sin badges. Se piden en paralelo con la página de
        // libros para no sumar una espera extra al cambiar de página.
        const [respuesta, respuestaPrestamos] = await Promise.all([
          api.get(ruta, { signal: controlador.signal }),
          api
            .get('/loans?state=active&limit=100', { signal: controlador.signal })
            .catch(() => null),
        ]);
        if (secuencia !== estado.secuencia) return;

        const meta = respuesta?.meta || {};
        estado.libros = main.normalizarLista(respuesta);
        estado.prestamos = mapaPrestamos(main.normalizarLista(respuestaPrestamos));
        estado.total = Number(meta.total) || 0;
        estado.totalPaginas = Number(meta.totalPages) || 0;
        render();
      } catch (error) {
        if (esAbortado(error, controlador) || secuencia !== estado.secuencia) return;
        const mensaje = error?.message || 'No se pudo cargar el catálogo.';
        ui.mostrarAlerta(errorEl, mensaje);
        ui.toast(mensaje, 'error');
        mostrarError(mensaje, true);
      } finally {
        if (estado.controlador === controlador) estado.controlador = null;
        estado.cargando = false;
        contenedor.removeAttribute('aria-busy');
      }
    }

    function render() {
      const total = estado.total;
      const paginas = Math.max(1, estado.totalPaginas);
      const inicio = (estado.pagina - 1) * estado.tamano;
      const visibles = estado.libros;
      const fin = inicio + visibles.length;

      if (estado.pagina > paginas && total > 0) {
        estado.pagina = paginas;
        cargarLibros();
        return;
      }

      if (total === 0) {
        const mensaje = estado.busqueda
          ? `No encontramos libros para «${estado.busqueda}».`
          : estado.filtro !== 'todos'
            ? 'No hay libros con este estado de lectura.'
            : 'Tu catálogo todavía está vacío.';
        contenedor.innerHTML = ui.emptyState({
          titulo: estado.busqueda ? 'Sin coincidencias' : 'Sin libros',
          mensaje,
          accion: estado.busqueda ? null : { texto: 'Agregar libro', href: 'create-item.html' },
        });
        if (barraEstado) barraEstado.textContent = '0 libros';
        if (paginacion) paginacion.hidden = true;
        if (botonImprimir) botonImprimir.disabled = true;
        return;
      }

      contenedor.innerHTML = visibles
        .map((libro) =>
          libroCard(libro, {
            acciones: true,
            mostrarPropietario: estado.verTodos,
            prestamo: estado.prestamos.get(String(libro.id)),
          })
        )
        .join('');

      if (barraEstado) {
        barraEstado.textContent = `Mostrando ${inicio + 1}–${fin} de ${total} ${total === 1 ? 'libro' : 'libros'}`;
      }

      if (paginacion) paginacion.hidden = false;
      if (botonAnterior) botonAnterior.disabled = estado.pagina <= 1;
      if (botonSiguiente) botonSiguiente.disabled = estado.pagina >= paginas;
      if (indicador) indicador.textContent = `Página ${estado.pagina} de ${paginas}`;
      if (botonImprimir) botonImprimir.disabled = false;
    }

    function irAPagina(pagina) {
      const paginas = Math.max(1, estado.totalPaginas);
      const destino = Math.min(Math.max(1, pagina), paginas);
      if (destino === estado.pagina) return;
      estado.pagina = destino;
      cargarLibros();
      const reducido = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      contenedor.focus({ preventScroll: true });
      contenedor.scrollIntoView({ behavior: reducido ? 'auto' : 'smooth', block: 'start' });
    }

    async function eliminarLibro(id, boton) {
      const libro = estado.libros.find((item) => String(item.id) === String(id));
      const titulo = texto(libro?.title, 'este libro');
      const confirmado = await ui.confirmar({
        titulo: 'Eliminar libro',
        mensaje: `¿Quieres eliminar «${titulo}»? Esta acción no se puede deshacer.`,
        textoOk: 'Eliminar',
        textoCancelar: 'Conservar',
        peligro: true,
      });
      if (!confirmado) return;

      ui.setLoading(boton, true);
      try {
        await api.del(`/books/${encodeURIComponent(id)}`);
        // El total y la página autoritativos vuelven en meta: recargamos.
        await cargarLibros();
        ui.toast('Libro eliminado del catálogo.', 'exito');
      } catch (error) {
        ui.setLoading(boton, false);
        const mensaje = error?.message || 'No se pudo eliminar el libro.';
        ui.mostrarAlerta(errorEl, mensaje);
        ui.toast(mensaje, 'error');
      }
    }

    async function prepararImpresion() {
      const impresion = document.getElementById('catalogo-impresion');
      if (!impresion) return;
      if (botonImprimir) botonImprimir.disabled = true;

      try {
        // La impresión también es completa: recorre las páginas que devuelve
        // el servidor con los filtros activos, sin volver a filtrar en cliente.
        const parametrosBase = new URLSearchParams({ limit: '100' });
        if (estado.busqueda) parametrosBase.set('search', estado.busqueda);
        if (estado.filtro !== 'todos') parametrosBase.set('status', estado.filtro);
        if (estado.verTodos) parametrosBase.set('scope', 'all');

        const primera = await api.get(`/books?page=1&${parametrosBase.toString()}`);
        const libros = [...main.normalizarLista(primera)];
        const totalPaginas = Number(primera?.meta?.totalPages) || 0;
        for (let pagina = 2; pagina <= totalPaginas; pagina += 1) {
          const restante = await api.get(`/books?page=${pagina}&${parametrosBase.toString()}`);
          libros.push(...main.normalizarLista(restante));
        }
        if (!libros.length) return;

        const fecha = ui.formatearFecha(new Date(), { day: 'numeric', month: 'long', year: 'numeric' });
        impresion.innerHTML =
          '<header class="impresion-catalogo__cabecera">' +
          '<h1>Librería Magna · Catálogo</h1>' +
          `<p>${libros.length} ${libros.length === 1 ? 'libro' : 'libros'} · ${ui.escapeHTML(fecha)}</p>` +
          '</header>' +
          '<div class="impresion-catalogo__rejilla">' +
          libros.map((libro) => libroCard(libro)).join('') +
          '</div>';
        impresion.querySelectorAll('img').forEach((imagen) => {
          imagen.loading = 'eager';
        });
        impresion.hidden = false;
        document.body.classList.add('imprimiendo');
        const limpiar = () => {
          impresion.hidden = true;
          document.body.classList.remove('imprimiendo');
          window.removeEventListener('afterprint', limpiar);
        };
        window.addEventListener('afterprint', limpiar, { once: true });
        window.print();
      } catch (error) {
        const mensaje = error?.message || 'No se pudo preparar la impresión del catálogo.';
        ui.mostrarAlerta(errorEl, mensaje);
        ui.toast(mensaje, 'error');
      } finally {
        if (botonImprimir) botonImprimir.disabled = false;
      }
    }

    /* Eventos */
    document.querySelectorAll('.filtros [data-filter]').forEach((boton) => {
      boton.addEventListener('click', () => {
        const filtro = boton.dataset.filter;
        if (!filtro) return;
        estado.filtro = filtro;
        estado.pagina = 1;
        document.querySelectorAll('.filtros [data-filter]').forEach((otro) => {
          const activo = otro === boton;
          otro.setAttribute('aria-pressed', String(activo));
          otro.classList.toggle('filtro--activo', activo);
        });
        estado.pagina = 1;
        cargarLibros();
      });
    });

    if (entradaBusqueda) {
      entradaBusqueda.addEventListener('input', () => {
        estado.busqueda = entradaBusqueda.value.trim();
        window.clearTimeout(temporizadorBusqueda);
        cancelarPeticion();
        if (barraEstado) {
          barraEstado.textContent = estado.busqueda
            ? `Buscando «${estado.busqueda}»…`
            : 'Cargando libros…';
        }
        temporizadorBusqueda = window.setTimeout(() => {
          estado.pagina = 1;
          cargarLibros();
        }, 300);
      });
    }

    if (botonAnterior) {
      botonAnterior.addEventListener('click', () => irAPagina(estado.pagina - 1));
    }
    if (botonSiguiente) {
      botonSiguiente.addEventListener('click', () => irAPagina(estado.pagina + 1));
    }
    if (botonImprimir) {
      botonImprimir.addEventListener('click', prepararImpresion);
    }

    contenedor.addEventListener('click', (evento) => {
      const eliminar = evento.target.closest('[data-accion="eliminar"]');
      if (eliminar) {
        eliminarLibro(eliminar.dataset.id, eliminar);
        return;
      }
      const reintentar = evento.target.closest('[data-empty-action]');
      if (reintentar) {
        cargarLibros();
      }
    });

    const alternarTodos = document.getElementById('check-todos');
    if (alternarTodos) {
      alternarTodos.addEventListener('change', () => {
        estado.verTodos = alternarTodos.checked;
        estado.pagina = 1;
        cargarLibros();
      });
    }

    requireSession().then((usuario) => {
      if (!usuario) return;
      const toggleAdmin = document.getElementById('admin-toggle');
      if (toggleAdmin && usuario.role === 'admin') toggleAdmin.hidden = false;
      cargarLibros();
    });
  }

  /* ============================================================
     FORMULARIOS
     ============================================================ */
  function limpiarErroresFormulario(formulario) {
    formulario.querySelectorAll('[aria-invalid="true"]').forEach((campo) => {
      ui.limpiarErrorCampo(campo, campo.dataset.errorId);
    });
    ui.ocultarAlerta('form-error');
  }

  function conectarErrores(campos) {
    campos.forEach((campo) => {
      if (!campo) return;
      campo.addEventListener('input', () => ui.limpiarErrorCampo(campo, campo.dataset.errorId));
      campo.addEventListener('change', () => ui.limpiarErrorCampo(campo, campo.dataset.errorId));
    });
  }

  /**
   * Validación temprana en el navegador. El backend vuelve a validar por
   * magic bytes: acá solo evitamos viajes obvios por tipo, tamaño o archivo
   * vacío.
   */
  function validarArchivoPortada(archivo) {
    if (!archivo) return { valido: true, mensaje: '' };

    const tipo = String(archivo.type || '').toLowerCase();
    const nombre = String(archivo.name || '');
    const tipoValido = TIPOS_PORTADA.has(tipo) || (tipo === '' && EXTENSION_PORTADA.test(nombre));

    if (!tipoValido) {
      return { valido: false, mensaje: 'La portada debe ser una imagen PNG, JPEG o WebP.' };
    }
    if (archivo.size > PORTADA_MAX_BYTES) {
      return { valido: false, mensaje: 'La portada no puede superar los 2 MB.' };
    }
    if (archivo.size === 0) {
      return { valido: false, mensaje: 'El archivo de portada está vacío.' };
    }
    return { valido: true, mensaje: '' };
  }

  function leerFormulario() {
    const paginasLeidas = leerEnteroOpcional('pages_read');
    return {
      title: document.getElementById('title')?.value.trim() || '',
      author: document.getElementById('author')?.value.trim() || '',
      genre: document.getElementById('genre')?.value || 'General',
      status: document.getElementById('status')?.value || 'por_leer',
      rating: Number(document.getElementById('rating')?.value) || 0,
      notes: document.getElementById('notes')?.value.trim() || '',
      pages_total: leerEnteroOpcional('pages_total'),
      pages_read: paginasLeidas === null ? 0 : paginasLeidas,
      started_at: document.getElementById('started_at')?.value || null,
      finished_at: document.getElementById('finished_at')?.value || null,
    };
  }

  function validarFormulario(formulario, datos) {
    let valido = true;
    const titulo = document.getElementById('title');
    const autor = document.getElementById('author');
    const notas = document.getElementById('notes');
    const paginasTotales = document.getElementById('pages_total');
    const paginasLeidas = document.getElementById('pages_read');
    const fechaInicio = document.getElementById('started_at');
    const fechaFin = document.getElementById('finished_at');

    if (!datos.title) {
      ui.marcarErrorCampo(titulo, 'El título es obligatorio.', 'title-error');
      valido = false;
    } else if (datos.title.length > LONGITUDES_MAXIMAS.title) {
      ui.marcarErrorCampo(
        titulo,
        `El título no puede superar los ${LONGITUDES_MAXIMAS.title} caracteres.`,
        'title-error'
      );
      valido = false;
    }

    if (!datos.author) {
      ui.marcarErrorCampo(autor, 'El autor es obligatorio.', 'author-error');
      valido = false;
    } else if (datos.author.length > LONGITUDES_MAXIMAS.author) {
      ui.marcarErrorCampo(
        autor,
        `El autor no puede superar los ${LONGITUDES_MAXIMAS.author} caracteres.`,
        'author-error'
      );
      valido = false;
    }

    if (datos.notes.length > LONGITUDES_MAXIMAS.notes) {
      ui.marcarErrorCampo(
        notas,
        `Las notas no pueden superar los ${LONGITUDES_MAXIMAS.notes} caracteres.`,
        'notes-error'
      );
      valido = false;
    }

    if (!ESTADOS.has(datos.status)) {
      ui.mostrarAlerta('form-error', 'Selecciona un estado de lectura válido.');
      valido = false;
    }

    if (!Number.isInteger(datos.rating) || datos.rating < 0 || datos.rating > 5) {
      ui.mostrarAlerta('form-error', 'La calificación debe estar entre 0 y 5.');
      valido = false;
    }

    if (datos.pages_total !== null && (!Number.isInteger(datos.pages_total) || datos.pages_total <= 0)) {
      ui.marcarErrorCampo(
        paginasTotales,
        'Las páginas totales deben ser un número entero mayor que cero.',
        'pages_total-error'
      );
      valido = false;
    }

    if (!Number.isInteger(datos.pages_read) || datos.pages_read < 0) {
      ui.marcarErrorCampo(
        paginasLeidas,
        'Las páginas leídas deben ser un número entero mayor o igual a cero.',
        'pages_read-error'
      );
      valido = false;
    }

    if (
      Number.isInteger(datos.pages_total) &&
      Number.isInteger(datos.pages_read) &&
      datos.pages_read > datos.pages_total
    ) {
      ui.marcarErrorCampo(
        paginasLeidas,
        'Las páginas leídas no pueden superar las páginas totales.',
        'pages_read-error'
      );
      valido = false;
    }

    if (!fechaISOValida(datos.started_at)) {
      ui.marcarErrorCampo(fechaInicio, 'La fecha de inicio no es válida.', 'started_at-error');
      valido = false;
    }

    if (!fechaISOValida(datos.finished_at)) {
      ui.marcarErrorCampo(fechaFin, 'La fecha de fin no es válida.', 'finished_at-error');
      valido = false;
    } else if (datos.finished_at && !datos.started_at) {
      ui.marcarErrorCampo(
        fechaFin,
        'La fecha de fin requiere una fecha de inicio.',
        'finished_at-error'
      );
      valido = false;
    } else if (datos.finished_at && datos.started_at && datos.finished_at < datos.started_at) {
      ui.marcarErrorCampo(
        fechaFin,
        'La fecha de fin no puede ser anterior a la fecha de inicio.',
        'finished_at-error'
      );
      valido = false;
    }

    if (!valido) ui.enfocarPrimerError(formulario);
    return valido;
  }

  function mostrarVistaPreviaPortada(fuente, alt) {
    const imagen = document.getElementById('portada-preview');
    if (!imagen) return;
    const figura = imagen.closest('.vista-previa');

    if (!fuente) {
      imagen.src = ui.PLACEHOLDER_PORTADA;
      imagen.alt = 'Vista previa no disponible';
      imagen.dataset.fallbackAplicado = '1';
      figura?.classList.add('vista-previa--vacia');
      return;
    }

    imagen.src = fuente;
    imagen.alt = alt || 'Vista previa de la portada';
    imagen.dataset.fallbackAplicado = '0';
    imagen.classList.remove('portada--vacia');
    figura?.classList.remove('vista-previa--vacia');
  }

  /**
   * Conecta el input de archivo con la vista previa y, en edición, con el
   * borrado de la portada. Devuelve el archivo elegido para que el envío
   * del formulario lo suba después de crear o actualizar el libro.
   */
  function configurarPortada({ portadaActual = '', obtenerId = null } = {}) {
    const entrada = document.getElementById('cover_file');
    if (!entrada) return null;

    const botonQuitar = document.getElementById('btn-quitar-portada');
    let archivo = null;
    let actual = String(portadaActual || '');
    // La CSP solo permite img-src 'self' data:, así que la vista previa usa
    // un data URL en lugar de blob:. `secuenciaLectura` descarta lecturas
    // viejas si la persona elige otro archivo mientras se lee el anterior.
    let secuenciaLectura = 0;

    function pintar() {
      if (archivo) {
        const secuencia = ++secuenciaLectura;
        const lector = new FileReader();
        lector.addEventListener(
          'load',
          () => {
            if (secuencia !== secuenciaLectura || !archivo) return;
            mostrarVistaPreviaPortada(
              String(lector.result || ''),
              'Vista previa de la portada seleccionada'
            );
          },
          { once: true }
        );
        lector.addEventListener(
          'error',
          () => {
            if (secuencia !== secuenciaLectura) return;
            ui.marcarErrorCampo(entrada, 'No se pudo leer el archivo de portada.', 'cover_file-error');
            mostrarVistaPreviaPortada('', 'Vista previa no disponible');
          },
          { once: true }
        );
        lector.readAsDataURL(archivo);
        return;
      }

      secuenciaLectura += 1;
      const fuente = actual ? ui.urlSegura(actual) : '';
      mostrarVistaPreviaPortada(fuente, fuente ? 'Portada actual del libro' : 'Vista previa no disponible');
    }

    entrada.addEventListener('change', () => {
      const seleccionado = entrada.files && entrada.files[0] ? entrada.files[0] : null;
      const revision = validarArchivoPortada(seleccionado);

      if (!revision.valido) {
        archivo = null;
        entrada.value = '';
        ui.marcarErrorCampo(entrada, revision.mensaje, 'cover_file-error');
        ui.toast(revision.mensaje, 'error');
        pintar();
        return;
      }

      archivo = seleccionado;
      ui.limpiarErrorCampo(entrada, 'cover_file-error');
      pintar();
    });

    if (botonQuitar) {
      botonQuitar.hidden = true;
      botonQuitar.addEventListener('click', async () => {
        const id = typeof obtenerId === 'function' ? obtenerId() : null;
        if (!id) return;

        const confirmado = await ui.confirmar({
          titulo: 'Quitar portada',
          mensaje: '¿Quieres eliminar la portada de este libro? El archivo se borra del servidor.',
          textoOk: 'Quitar',
          textoCancelar: 'Conservar',
          peligro: true,
        });
        if (!confirmado) return;

        ui.setLoading(botonQuitar, true);
        try {
          await api.del(`/books/${encodeURIComponent(id)}/cover`);
          actual = '';
          archivo = null;
          entrada.value = '';
          botonQuitar.hidden = true;
          ui.limpiarErrorCampo(entrada, 'cover_file-error');
          ui.toast('Portada eliminada.', 'exito');
          pintar();
        } catch (error) {
          ui.toast(error?.message || 'No se pudo quitar la portada.', 'error');
        } finally {
          ui.setLoading(botonQuitar, false);
        }
      });
    }

    pintar();

    return {
      archivoSeleccionado: () => archivo,
      setPortadaActual(nueva) {
        actual = String(nueva || '');
        // Solo se puede quitar una portada servida por la API. Una URL
        // heredada (externa o de assets) no tiene archivo que borrar.
        const id = typeof obtenerId === 'function' ? obtenerId() : null;
        const esSubida = Boolean(id) && actual === `/api/books/${id}/cover`;
        if (botonQuitar) botonQuitar.hidden = !esSubida;
        if (!archivo) pintar();
      },
      limpiar() {
        secuenciaLectura += 1;
      },
    };
  }

  /** Resumen vivo del progreso mientras se cargan páginas totales/leídas. */
  function actualizarResumenProgreso() {
    const contenedor = document.getElementById('progreso-resumen');
    const texto = document.getElementById('progreso-resumen-texto');
    const barra = document.getElementById('progreso-resumen-barra');
    if (!contenedor || !texto || !barra) return;

    const total = leerEnteroOpcional('pages_total');
    const leidasRaw = leerEnteroOpcional('pages_read');
    const leidas = leidasRaw === null ? 0 : leidasRaw;
    const porcentaje = calcularProgreso(leidas, total);

    if (
      porcentaje === null ||
      !Number.isFinite(total) ||
      total <= 0 ||
      !Number.isFinite(leidas) ||
      leidas < 0 ||
      leidas > total
    ) {
      contenedor.hidden = true;
      return;
    }

    contenedor.hidden = false;
    texto.textContent = `${porcentaje} % leído · ${leidas} de ${total} páginas`;
    barra.value = porcentaje;
    barra.textContent = `${porcentaje} %`;
    barra.setAttribute('aria-label', `Progreso de lectura: ${porcentaje} %`);
  }

  function conectarProgreso() {
    ['pages_total', 'pages_read'].forEach((id) => {
      const campo = document.getElementById(id);
      if (campo) campo.addEventListener('input', actualizarResumenProgreso);
    });
    actualizarResumenProgreso();
  }

  async function guardarLibro(evento, formulario, esEdicion, controlPortada = null) {
    evento.preventDefault();
    limpiarErroresFormulario(formulario);
    const datos = leerFormulario();
    if (!validarFormulario(formulario, datos)) return;

    const boton = document.getElementById('btn-guardar');
    ui.setLoading(boton, true);
    try {
      const id = document.getElementById('book-id')?.value;
      const respuesta = esEdicion
        ? await api.put(`/books/${encodeURIComponent(id)}`, datos)
        : await api.post('/books', datos);
      const idGuardado = esEdicion ? id : respuesta?.book?.id;
      const archivo = controlPortada?.archivoSeleccionado() || null;
      let mensaje = respuesta?.message || (esEdicion ? 'Libro actualizado.' : 'Libro agregado.');

      if (archivo) {
        if (!idGuardado) {
          throw new api.ApiError('El libro se guardó, pero no se pudo identificar para subir la portada.');
        }
        try {
          await api.subir(`/books/${encodeURIComponent(idGuardado)}/cover`, archivo);
          mensaje = esEdicion ? 'Libro y portada actualizados.' : 'Libro agregado con portada.';
        } catch (errorPortada) {
          // El libro ya quedó guardado: informamos el fallo parcial sin
          // perder el trabajo y dejamos reintentar la portada.
          const detalle = errorPortada?.message || 'No se pudo subir la portada.';
          ui.mostrarAlerta('form-error', `El libro se guardó, pero la portada no: ${detalle}`);
          ui.toast(detalle, 'error');
          ui.setLoading(boton, false);
          return;
        }
        controlPortada.limpiar();
      }

      ui.toast(mensaje, 'exito');
      window.setTimeout(() => window.location.assign('items.html'), 500);
    } catch (error) {
      const mensaje = error?.message || 'No se pudo guardar el libro.';
      ui.mostrarAlerta('form-error', mensaje);
      ui.toast(mensaje, 'error');
      ui.setLoading(boton, false);
      const primerCampo = formulario.querySelector('[aria-invalid="true"]');
      if (primerCampo) primerCampo.focus();
    }
  }

  function iniciarCrearLibro() {
    const formulario = document.getElementById('book-form');
    if (!formulario) return;

    conectarErrores([
      document.getElementById('title'),
      document.getElementById('author'),
      document.getElementById('cover_file'),
      document.getElementById('notes'),
      document.getElementById('pages_total'),
      document.getElementById('pages_read'),
      document.getElementById('started_at'),
      document.getElementById('finished_at'),
    ]);
    const controlPortada = configurarPortada();
    conectarProgreso();

    requireSession().then((usuario) => {
      if (!usuario) return;
    });

    formulario.addEventListener('submit', (evento) =>
      guardarLibro(evento, formulario, false, controlPortada)
    );
  }

  /**
   * Panel de préstamos de la ficha del libro: alta, historial y
   * devolución. La lista incluye devueltos para conservar la memoria
   * de a quién se prestó cada ejemplar.
   */
  function iniciarPrestamosLibro(libro) {
    const formulario = document.getElementById('loan-form');
    const lista = document.getElementById('prestamos-lista');
    if (!formulario || !lista || !libro) return;

    const nombre = document.getElementById('loaned_to');
    const fechaDesde = document.getElementById('loaned_at');
    const fechaVence = document.getElementById('due_date');
    const notas = document.getElementById('loan_notes');
    const boton = document.getElementById('btn-prestar');

    function fechaLocal(fecha) {
      const anio = fecha.getFullYear();
      const mes = String(fecha.getMonth() + 1).padStart(2, '0');
      const dia = String(fecha.getDate()).padStart(2, '0');
      return `${anio}-${mes}-${dia}`;
    }

    function fechasPorDefecto() {
      const hoy = new Date();
      if (fechaDesde && !fechaDesde.value) fechaDesde.value = fechaLocal(hoy);
      if (fechaVence && !fechaVence.value) {
        const vence = new Date(hoy);
        vence.setDate(vence.getDate() + 14);
        fechaVence.value = fechaLocal(vence);
      }
    }

    async function cargar() {
      lista.setAttribute('aria-busy', 'true');
      try {
        const respuesta = await api.get(
          `/loans?book_id=${encodeURIComponent(libro.id)}&limit=100`
        );
        const prestamos = main.normalizarLista(respuesta);
        lista.innerHTML = prestamos.length
          ? prestamos.map(prestamoHTML).join('')
          : '<p class="texto-suave">Todavía no registraste préstamos de este libro.</p>';
      } catch (error) {
        lista.innerHTML =
          '<p class="texto-suave">No se pudo cargar el historial de préstamos.</p>';
        ui.toast(error?.message || 'No se pudo cargar el historial de préstamos.', 'error');
      } finally {
        lista.removeAttribute('aria-busy');
      }
    }

    [nombre, fechaVence].forEach((campo) => {
      if (!campo) return;
      campo.addEventListener('input', () => ui.limpiarErrorCampo(campo, campo.dataset.errorId));
    });

    formulario.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      ui.ocultarAlerta('prestamos-error');
      [nombre, fechaVence].forEach((campo) => {
        if (campo) ui.limpiarErrorCampo(campo, campo.dataset.errorId);
      });

      const prestatario = nombre?.value.trim() || '';
      const vencimiento = fechaVence?.value || '';
      let valido = true;

      if (!prestatario) {
        ui.marcarErrorCampo(nombre, 'El nombre de la persona es obligatorio.', 'loaned_to-error');
        valido = false;
      }
      if (!vencimiento) {
        ui.marcarErrorCampo(fechaVence, 'Indicá hasta cuándo se presta.', 'due_date-error');
        valido = false;
      }
      if (!valido) {
        ui.enfocarPrimerError(formulario);
        return;
      }

      const datos = {
        book_id: libro.id,
        loaned_to: prestatario,
        due_date: vencimiento,
        notes: notas?.value.trim() || '',
      };
      if (fechaDesde?.value) datos.loaned_at = fechaDesde.value;

      ui.setLoading(boton, true);
      try {
        const respuesta = await api.post('/loans', datos);
        ui.toast(respuesta?.message || 'Préstamo registrado.', 'exito');
        formulario.reset();
        fechasPorDefecto();
        await cargar();
      } catch (error) {
        const mensaje = error?.message || 'No se pudo registrar el préstamo.';
        ui.mostrarAlerta('prestamos-error', mensaje);
        ui.toast(mensaje, 'error');
      } finally {
        ui.setLoading(boton, false);
      }
    });

    lista.addEventListener('click', async (evento) => {
      const botonDevolver = evento.target.closest('[data-devolver]');
      if (!botonDevolver) return;
      const id = botonDevolver.dataset.devolver;
      if (!id) return;

      const confirmado = await ui.confirmar({
        titulo: 'Marcar préstamo como devuelto',
        mensaje: '¿Confirmas que el libro volvió? La fecha de devolución será la de hoy.',
        textoOk: 'Sí, volvió',
        textoCancelar: 'Cancelar',
      });
      if (!confirmado) return;

      ui.setLoading(botonDevolver, true);
      try {
        const respuesta = await api.put(`/loans/${encodeURIComponent(id)}/return`, {});
        ui.toast(respuesta?.message || 'Préstamo devuelto.', 'exito');
        await cargar();
      } catch (error) {
        ui.toast(error?.message || 'No se pudo marcar la devolución.', 'error');
        ui.setLoading(botonDevolver, false);
      }
    });

    fechasPorDefecto();
    cargar();
  }

  function iniciarEditarLibro() {
    const formulario = document.getElementById('edit-book-form');
    if (!formulario) return;

    const cargando = document.getElementById('form-cargando');
    const estadoError = document.getElementById('form-estado');
    const contenedorFormulario = document.getElementById('form-editar');
    const parametros = new URLSearchParams(window.location.search);
    const id = parametros.get('id');
    const boton = document.getElementById('btn-guardar');

    conectarErrores([
      document.getElementById('title'),
      document.getElementById('author'),
      document.getElementById('cover_file'),
      document.getElementById('notes'),
      document.getElementById('pages_total'),
      document.getElementById('pages_read'),
      document.getElementById('started_at'),
      document.getElementById('finished_at'),
    ]);
    const controlPortada = configurarPortada({
      obtenerId: () => document.getElementById('book-id')?.value || null,
    });
    conectarProgreso();

    function mostrarNoEncontrado(mensaje) {
      if (cargando) cargando.hidden = true;
      if (contenedorFormulario) contenedorFormulario.hidden = true;
      if (estadoError) {
        estadoError.innerHTML = ui.emptyState({
          titulo: 'No se pudo abrir el libro',
          mensaje,
          accion: { texto: 'Volver al catálogo', href: 'items.html' },
        });
        estadoError.hidden = false;
      }
    }

    if (!id) {
      mostrarNoEncontrado('El enlace no incluye un identificador de libro.');
      return;
    }

    requireSession().then(async (usuario) => {
      if (!usuario) return;
      try {
        const respuesta = await api.get(`/books/${encodeURIComponent(id)}`);
        const libro = respuesta?.book;
        if (!libro) throw new api.ApiError('Libro no encontrado.', { status: 404 });
        document.getElementById('book-id').value = libro.id;
        document.getElementById('title').value = libro.title || '';
        document.getElementById('author').value = libro.author || '';
        const genero = document.getElementById('genre');
        const generoLibro = libro.genre || 'General';
        if (genero && !Array.from(genero.options).some((opcion) => opcion.value === generoLibro)) {
          genero.add(new Option(generoLibro, generoLibro));
        }
        if (genero) genero.value = generoLibro;
        document.getElementById('status').value = libro.status || 'por_leer';
        document.getElementById('rating').value = String(libro.rating || 0);
        document.getElementById('notes').value = libro.notes || '';
        const totalPaginas = document.getElementById('pages_total');
        const leidasPaginas = document.getElementById('pages_read');
        if (totalPaginas) totalPaginas.value = libro.pages_total ?? '';
        if (leidasPaginas) leidasPaginas.value = String(libro.pages_read ?? 0);
        document.getElementById('started_at').value = String(libro.started_at || '').slice(0, 10);
        document.getElementById('finished_at').value = String(libro.finished_at || '').slice(0, 10);
        actualizarResumenProgreso();
        controlPortada?.setPortadaActual(libro.cover_url || '');
        if (cargando) cargando.hidden = true;
        if (contenedorFormulario) contenedorFormulario.hidden = false;
        if (boton) boton.disabled = false;
        iniciarPrestamosLibro(libro);
      } catch (error) {
        mostrarNoEncontrado(error?.message || 'El libro no existe o no tienes acceso a él.');
        ui.toast(error?.message || 'No se pudo cargar el libro.', 'error');
      }
    });

    formulario.addEventListener('submit', (evento) =>
      guardarLibro(evento, formulario, true, controlPortada)
    );
  }

  /* ---------- Arranque ---------- */
  if (document.getElementById('stats-container')) iniciarDashboard();
  else if (document.getElementById('books-container')) iniciarCatalogo();
  else if (document.getElementById('book-form')) iniciarCrearLibro();
  else if (document.getElementById('edit-book-form')) iniciarEditarLibro();
})();
