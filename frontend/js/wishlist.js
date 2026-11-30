/* ============================================================
   wishlist.js — Lista de deseos
   CRUD de los libros que se quieren comprar, con prioridad,
   precio estimado, filtro pendientes/comprados y paginación.
   ============================================================ */
(function () {
  'use strict';

  const TAMANO_PAGINA = 10;
  const MENSAJE_NO_ENCONTRADO = 'Ese ítem ya no existe o no es tuyo.';

  const estado = {
    page: 1,
    limit: TAMANO_PAGINA,
    bought: false,
    totalPages: 0,
    editandoId: null,
  };

  const itemsPorId = new Map();
  let controlador = null;

  function $(id) {
    return document.getElementById(id);
  }

  function texto(valor, alternativo = '') {
    const limpio = String(valor ?? '').trim();
    return limpio || alternativo;
  }

  function esAbortado(error) {
    return error?.name === 'AbortError';
  }

  function formatearPrecio(valor) {
    const numero = Number(valor);
    if (!Number.isFinite(numero)) return '';
    try {
      return new Intl.NumberFormat('es-CL', {
        maximumFractionDigits: 2,
      }).format(numero);
    } catch {
      return String(numero);
    }
  }

  function mostrarError(mensaje) {
    ui.mostrarAlerta('wishlist-error', mensaje);
  }

  function limpiarError() {
    ui.ocultarAlerta('wishlist-error');
  }

  /* ---------- Render ---------- */
  function itemHTML(item) {
    const id = Number(item.id);
    const titulo = texto(item.title, 'Libro sin título');
    const autor = texto(item.author);
    const genero = texto(item.genre);
    const notas = texto(item.notes);
    const prioridad = Math.min(5, Math.max(1, Number(item.priority) || 3));
    const tienePrecio = item.price !== null && item.price !== undefined && item.price !== '';
    const comprado = Boolean(item.bought_at);
    const idSeguro = ui.escapeHTML(id);

    const meta = [];
    if (autor) meta.push(`<span>${ui.escapeHTML(autor)}</span>`);
    if (genero) meta.push(`<span>${ui.escapeHTML(genero)}</span>`);
    if (tienePrecio) {
      meta.push(
        `<span class="deseo__precio">Precio estimado: ${ui.escapeHTML(formatearPrecio(item.price))}</span>`
      );
    }

    const estadoTexto = comprado ? `Comprado el ${ui.formatearFecha(item.bought_at)}` : 'Pendiente de compra';

    const accionCompra = comprado
      ? `<button class="boton boton--fantasma boton--chico" type="button" data-accion="reabrir" data-id="${idSeguro}">Volver a pendientes</button>`
      : `<button class="boton boton--fantasma boton--chico" type="button" data-accion="comprar" data-id="${idSeguro}">Marcar comprado</button>`;

    return (
      `<article class="deseo${comprado ? ' deseo--comprado' : ''}" data-id="${idSeguro}">` +
      '<div class="deseo__cabecera">' +
      `<span class="deseo__prioridad deseo__prioridad--${prioridad}" title="Prioridad ${prioridad}">P${prioridad}</span>` +
      `<h3 class="deseo__titulo">${ui.escapeHTML(titulo)}</h3>` +
      '</div>' +
      (meta.length > 0 ? `<p class="deseo__meta">${meta.join('')}</p>` : '') +
      (notas ? `<p class="deseo__notas">“${ui.escapeHTML(notas)}”</p>` : '') +
      `<p class="deseo__estado">${ui.escapeHTML(estadoTexto)}</p>` +
      '<div class="deseo__acciones">' +
      `<button class="boton boton--fantasma boton--chico" type="button" data-accion="editar" data-id="${idSeguro}">Editar</button>` +
      accionCompra +
      `<button class="boton boton--fantasma boton--chico deseo__eliminar" type="button" data-accion="eliminar" data-id="${idSeguro}">Eliminar</button>` +
      '</div></article>'
    );
  }

  function mensajeVacio() {
    if (estado.bought === true) {
      return {
        titulo: 'Todavía no marcaste compras',
        mensaje: 'Cuando compres un libro de la lista, marcalo como comprado para conservar el historial.',
      };
    }
    if (estado.bought === false) {
      return {
        titulo: 'No tenés pendientes',
        mensaje: 'Anotá el próximo libro que quieras comprar y aparecerá acá, separado de tu catálogo.',
      };
    }
    return {
      titulo: 'La lista está vacía',
      mensaje: 'Agregá el primer libro que quieras comprar para empezar tu lista de deseos.',
    };
  }

  function render(items, meta) {
    const contenedor = $('wishlist-lista');
    if (!contenedor) return;

    itemsPorId.clear();
    for (const item of items) itemsPorId.set(Number(item.id), item);

    if (items.length === 0) {
      const vacio = mensajeVacio();
      contenedor.innerHTML = ui.emptyState({
        titulo: vacio.titulo,
        mensaje: vacio.mensaje,
        accion: { texto: 'Agregar un deseo' },
      });
    } else {
      contenedor.innerHTML = items.map(itemHTML).join('');
    }

    estado.totalPages = Number(meta?.totalPages) || 0;
    actualizarPaginacion();
    actualizarContador(meta?.total);
  }

  function actualizarContador(total) {
    const contador = $('wishlist-contador');
    if (!contador) return;
    const numero = Number(total) || 0;
    const etiqueta = numero === 1 ? 'ítem' : 'ítems';
    const filtro = estado.bought === true ? 'comprados' : estado.bought === false ? 'pendientes' : 'en total';
    contador.textContent = `${numero} ${etiqueta} ${filtro}`;
  }

  function actualizarPaginacion() {
    const nav = $('wishlist-paginacion');
    const indicador = $('wishlist-indicador');
    const anterior = $('wishlist-anterior');
    const siguiente = $('wishlist-siguiente');
    if (!nav || !indicador || !anterior || !siguiente) return;

    const totalPaginas = Math.max(estado.totalPages, 0);
    nav.hidden = totalPaginas <= 1;
    indicador.textContent = `Página ${estado.page} de ${Math.max(totalPaginas, 1)}`;
    anterior.disabled = estado.page <= 1;
    siguiente.disabled = estado.page >= totalPaginas;
  }

  /* ---------- Carga ---------- */
  async function cargar() {
    const contenedor = $('wishlist-lista');
    if (!contenedor) return;

    if (controlador) controlador.abort();
    controlador = new AbortController();

    limpiarError();
    ui.cargandoRegion(contenedor, true);

    const parametros = new URLSearchParams({
      page: String(estado.page),
      limit: String(estado.limit),
    });
    if (estado.bought !== undefined) parametros.set('bought', String(estado.bought));

    try {
      const respuesta = await api.get(`/wishlist?${parametros.toString()}`, {
        signal: controlador.signal,
      });
      const items = Array.isArray(respuesta?.data) ? respuesta.data : [];
      const meta = respuesta?.meta || {};
      render(items, meta);
    } catch (error) {
      if (esAbortado(error)) return;
      render([], { total: 0, totalPages: 0 });
      mostrarError(error?.message || 'No se pudo cargar la lista de deseos.');
    } finally {
      ui.cargandoRegion(contenedor, false);
    }
  }

  /* ---------- Formulario ---------- */
  function limpiarFormulario() {
    const formulario = $('wishlist-form');
    if (formulario) formulario.reset();
    estado.editandoId = null;

    const id = $('wishlist-id');
    if (id) id.value = '';

    const boton = $('wishlist-guardar');
    if (boton) boton.textContent = 'Agregar a la lista';

    const cancelar = $('wishlist-cancelar');
    if (cancelar) cancelar.hidden = true;

    ui.limpiarErrorCampo($('wishlist-titulo'), 'wishlist-titulo-error');
  }

  function cargarEnFormulario(item) {
    estado.editandoId = Number(item.id);
    $('wishlist-id').value = String(item.id);
    $('wishlist-titulo').value = item.title || '';
    $('wishlist-autor').value = item.author || '';
    $('wishlist-genero').value = item.genre || '';
    $('wishlist-prioridad').value = String(item.priority || 3);
    $('wishlist-precio').value = item.price === null || item.price === undefined ? '' : String(item.price);
    $('wishlist-notas').value = item.notes || '';

    $('wishlist-guardar').textContent = 'Guardar cambios';
    $('wishlist-cancelar').hidden = false;
    $('wishlist-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('wishlist-titulo').focus({ preventScroll: true });
  }

  function datosDelFormulario() {
    const precio = $('wishlist-precio').value.trim();
    return {
      title: $('wishlist-titulo').value.trim(),
      author: $('wishlist-autor').value.trim(),
      genre: $('wishlist-genero').value || null,
      priority: Number($('wishlist-prioridad').value) || 3,
      price: precio === '' ? null : Number(precio),
      notes: $('wishlist-notas').value.trim(),
    };
  }

  function validarFormulario(datos) {
    if (!datos.title) {
      ui.marcarErrorCampo($('wishlist-titulo'), 'El título es obligatorio.', 'wishlist-titulo-error');
      $('wishlist-titulo').focus();
      return false;
    }
    ui.limpiarErrorCampo($('wishlist-titulo'), 'wishlist-titulo-error');

    if (datos.price !== null && (!Number.isFinite(datos.price) || datos.price < 0)) {
      mostrarError('El precio estimado debe ser un número mayor o igual a cero.');
      $('wishlist-precio').focus();
      return false;
    }
    return true;
  }

  async function guardar(evento) {
    evento.preventDefault();
    limpiarError();

    const datos = datosDelFormulario();
    if (!validarFormulario(datos)) return;

    const boton = $('wishlist-guardar');
    const editando = estado.editandoId !== null;
    ui.setLoading(boton, true);

    try {
      const respuesta = editando
        ? await api.put(`/wishlist/${encodeURIComponent(estado.editandoId)}`, datos)
        : await api.post('/wishlist', datos);

      ui.toast(respuesta?.message || (editando ? 'Ítem actualizado.' : 'Ítem agregado.'), 'exito');
      limpiarFormulario();
      estado.page = 1;
      await cargar();
    } catch (error) {
      mostrarError(error?.message || 'No se pudo guardar el ítem.');
      ui.toast(error?.message || 'No se pudo guardar el ítem.', 'error');
    } finally {
      ui.setLoading(boton, false);
    }
  }

  /* ---------- Acciones de la lista ---------- */
  async function cambiarCompra(id, comprado, boton) {
    ui.setLoading(boton, true);
    try {
      const respuesta = await api.put(`/wishlist/${encodeURIComponent(id)}`, {
        bought_at: comprado ? new Date().toISOString() : null,
      });
      ui.toast(respuesta?.message || (comprado ? 'Ítem marcado como comprado.' : 'Ítem pendiente.'), 'exito');
      await cargar();
    } catch (error) {
      if (error?.status === 404) {
        ui.toast(MENSAJE_NO_ENCONTRADO, 'error');
        await cargar();
      } else {
        ui.toast(error?.message || 'No se pudo actualizar el ítem.', 'error');
      }
    } finally {
      ui.setLoading(boton, false);
    }
  }

  async function eliminar(id, titulo) {
    const confirmado = await ui.confirmar({
      titulo: 'Eliminar de la lista',
      mensaje: `¿Querés quitar “${titulo}” de tu lista de deseos?`,
      textoOk: 'Eliminar',
      textoCancelar: 'Cancelar',
    });
    if (!confirmado) return;

    try {
      await api.del(`/wishlist/${encodeURIComponent(id)}`);
      ui.toast('Ítem eliminado de la lista de deseos.', 'exito');
      if (itemsPorId.size <= 1 && estado.page > 1) estado.page -= 1;
      await cargar();
    } catch (error) {
      if (error?.status === 404) ui.toast(MENSAJE_NO_ENCONTRADO, 'error');
      else ui.toast(error?.message || 'No se pudo eliminar el ítem.', 'error');
      await cargar();
    }
  }

  function conectarEventos() {
    $('wishlist-form')?.addEventListener('submit', guardar);

    $('wishlist-cancelar')?.addEventListener('click', () => {
      limpiarFormulario();
      $('wishlist-titulo')?.focus();
    });

    $('wishlist-lista')?.addEventListener('click', (evento) => {
      const vacio = evento.target.closest('[data-empty-action]');
      if (vacio) {
        $('wishlist-form')?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
        $('wishlist-titulo')?.focus({ preventScroll: true });
        return;
      }

      const boton = evento.target.closest('[data-accion]');
      if (!boton) return;

      const id = Number(boton.dataset.id);
      const item = itemsPorId.get(id);
      if (!item) return;

      if (boton.dataset.accion === 'editar') cargarEnFormulario(item);
      else if (boton.dataset.accion === 'comprar') cambiarCompra(id, true, boton);
      else if (boton.dataset.accion === 'reabrir') cambiarCompra(id, false, boton);
      else if (boton.dataset.accion === 'eliminar') eliminar(id, texto(item.title, 'este libro'));
    });

    document.querySelectorAll('[data-bought]').forEach((boton) => {
      boton.addEventListener('click', () => {
        const valor = boton.dataset.bought;
        estado.bought = valor === '' ? undefined : valor === 'true';
        estado.page = 1;

        document.querySelectorAll('[data-bought]').forEach((otro) => {
          const activo = otro === boton;
          otro.classList.toggle('filtro--activo', activo);
          otro.setAttribute('aria-pressed', String(activo));
        });

        cargar();
      });
    });

    $('wishlist-anterior')?.addEventListener('click', () => {
      if (estado.page <= 1) return;
      estado.page -= 1;
      cargar();
    });

    $('wishlist-siguiente')?.addEventListener('click', () => {
      if (estado.page >= estado.totalPages) return;
      estado.page += 1;
      cargar();
    });
  }

  /* ---------- Arranque ---------- */
  function iniciar() {
    if (!$('wishlist-form')) return;

    conectarEventos();

    requireSession().then((usuario) => {
      if (!usuario) return;
      cargar();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciar, { once: true });
  } else {
    iniciar();
  }
})();
