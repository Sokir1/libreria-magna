/* ============================================================
   admin.js — Panel de administración
   Usuarios con cambios de rol y bajas, más un catálogo de libros
   paginado y filtrado en el servidor.
   ============================================================ */
(function () {
  'use strict';

  const TAMANO_PAGINA = 8;
  const TAMANO_LIBROS = 8;
  const ETIQUETAS_ROL = { admin: 'Administrador', user: 'Usuario', visitante: 'Visitante' };
  const CLASES_ROL = { admin: 'insignia--admin', user: 'insignia--usuario', visitante: 'insignia--visitante' };

  const ICONO_EDITAR =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true" focusable="false">' +
    '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';

  const ICONO_ELIMINAR =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true" focusable="false">' +
    '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>';

  function iniciarAdmin() {
    const tbody = document.getElementById('users-table');
    if (!tbody) return;

    const estado = {
      usuarios: [],
      usuariosTotal: 0,
      usuariosTotalPaginas: 0,
      usuariosPagina: 1,
      usuariosBusqueda: '',
      usuariosRol: '',
      usuariosSecuencia: 0,
      libros: [],
      usuarioActual: null,
      librosPagina: 1,
      librosTotal: 0,
      librosTotalPaginas: 0,
      librosBusqueda: '',
      librosEstado: '',
      cargandoLibros: false,
      librosSecuencia: 0,
    };

    const errorEl = document.getElementById('admin-error');
    const feedback = document.getElementById('admin-feedback');
    const paginacion = document.getElementById('paginacion-usuarios');
    const botonAnterior = document.getElementById('usuarios-anterior');
    const botonSiguiente = document.getElementById('usuarios-siguiente');
    const indicador = document.getElementById('usuarios-indicador');
    const contador = document.getElementById('usuarios-contador');
    const entradaUsuarios = document.getElementById('admin-usuarios-busqueda');
    const filtroUsuarios = document.getElementById('admin-usuarios-rol');

    const tbodyLibros = document.getElementById('admin-books-table');
    const librosContador = document.getElementById('admin-libros-contador');
    const librosPaginacion = document.getElementById('paginacion-libros');
    const librosAnterior = document.getElementById('libros-anterior');
    const librosSiguiente = document.getElementById('libros-siguiente');
    const librosIndicador = document.getElementById('libros-indicador');
    const entradaLibros = document.getElementById('admin-libros-busqueda');
    const filtroLibros = document.getElementById('admin-libros-estado');

    let temporizadorUsuarios = null;
    let temporizadorLibros = null;

    function anunciar(mensaje) {
      if (feedback) feedback.textContent = mensaje;
    }

    function filaVacia(mensaje, conAccion, columnas = 6) {
      return (
        `<tr><td colspan="${columnas}">` +
        ui.emptyState({
          titulo: conAccion ? 'No se pudieron cargar los datos' : 'Sin resultados',
          mensaje,
          accion: conAccion ? { texto: 'Reintentar' } : null,
        }) +
        '</td></tr>'
      );
    }

    function opcionesRol(seleccionado) {
      return ['user', 'admin', 'visitante']
        .map(
          (rol) =>
            `<option value="${rol}"${rol === seleccionado ? ' selected' : ''}>${ETIQUETAS_ROL[rol]}</option>`
        )
        .join('');
    }

    function accionUsuario(usuario) {
      if (String(usuario.id) === String(estado.usuarioActual?.id)) {
        return '<span class="texto-tenue">Tu cuenta</span>';
      }
      const nombre = ui.escapeHTML(usuario.name || 'usuario');
      return (
        '<div class="tabla__acciones">' +
        `<label class="sr-only" for="rol-${ui.escapeHTML(usuario.id)}">Rol de ${nombre}</label>` +
        `<select class="campo__control campo__control--compacto" id="rol-${ui.escapeHTML(usuario.id)}" data-accion="rol" data-id="${ui.escapeHTML(usuario.id)}" data-rol-actual="${ui.escapeHTML(usuario.role)}">` +
        opcionesRol(usuario.role) +
        '</select>' +
        `<button class="boton-icono boton-icono--peligro" type="button" data-accion="eliminar" data-id="${ui.escapeHTML(usuario.id)}" aria-label="Eliminar a ${nombre}" title="Eliminar usuario">` +
        ICONO_ELIMINAR +
        '</button></div>'
      );
    }

    function renderUsuarios() {
      const total = estado.usuariosTotal;
      const paginas = Math.max(1, estado.usuariosTotalPaginas);
      const inicio = (estado.usuariosPagina - 1) * TAMANO_PAGINA;
      const visibles = estado.usuarios;

      if (estado.usuariosPagina > paginas && total > 0) {
        estado.usuariosPagina = paginas;
        cargarUsuarios();
        return;
      }

      if (contador) {
        contador.textContent = total
          ? `Mostrando ${inicio + 1}–${inicio + visibles.length} de ${total} ${total === 1 ? 'usuario' : 'usuarios'}`
          : '0 usuarios';
      }

      if (!visibles.length) {
        tbody.innerHTML = filaVacia(
          estado.usuariosBusqueda || estado.usuariosRol
            ? 'No hay usuarios que coincidan con la búsqueda o el filtro.'
            : 'Todavía no hay cuentas registradas.',
          false
        );
        if (paginacion) paginacion.hidden = true;
        return;
      }

      tbody.innerHTML = visibles
        .map((usuario) => {
          const rol = ETIQUETAS_ROL[usuario.role] ? usuario.role : 'user';
          const rolClase = CLASES_ROL[rol];
          return (
            `<tr data-id="${ui.escapeHTML(usuario.id)}">` +
            `<td class="tabla__id">${ui.escapeHTML(usuario.id)}</td>` +
            `<td>${ui.escapeHTML(usuario.name || '—')}</td>` +
            `<td class="tabla__correo">${ui.escapeHTML(usuario.email || '—')}</td>` +
            `<td><span class="insignia ${rolClase}">${ETIQUETAS_ROL[rol]}</span></td>` +
            `<td>${ui.formatearFecha(usuario.created_at)}</td>` +
            `<td>${accionUsuario(usuario)}</td>` +
            '</tr>'
          );
        })
        .join('');

      if (paginacion) paginacion.hidden = total <= 0;
      if (botonAnterior) botonAnterior.disabled = estado.usuariosPagina <= 1;
      if (botonSiguiente) botonSiguiente.disabled = estado.usuariosPagina >= paginas;
      if (indicador) indicador.textContent = `Página ${estado.usuariosPagina} de ${paginas}`;
    }

    function actualizarTotalUsuarios(total) {
      const totalUsuarios = document.getElementById('admin-total-users');
      if (totalUsuarios) totalUsuarios.textContent = String(Number(total) || 0);
    }

    function actualizarResumenLibros(libros, leidos) {
      const totalLibros = document.getElementById('admin-total-books');
      const totalLeidos = document.getElementById('admin-total-leidos');
      if (totalLibros) totalLibros.textContent = String(Number(libros) || 0);
      if (totalLeidos) totalLeidos.textContent = String(Number(leidos) || 0);
    }

    async function cargarUsuarios() {
      const secuencia = ++estado.usuariosSecuencia;
      ui.ocultarAlerta(errorEl);
      tbody.innerHTML = ui.skeleton('tabla', 6);
      if (paginacion) paginacion.hidden = true;

      // El backend pagina, busca por nombre/email y filtra por rol: la tabla
      // nunca trae más de una página. Los parámetros vacíos se omiten solos.
      const parametros = new URLSearchParams({
        page: String(estado.usuariosPagina),
        limit: String(TAMANO_PAGINA),
        q: estado.usuariosBusqueda,
        role: estado.usuariosRol,
      });

      try {
        const respuesta = await api.get(`/users?${parametros.toString()}`);
        if (secuencia !== estado.usuariosSecuencia) return;

        const meta = respuesta?.meta || {};
        estado.usuarios = main.normalizarLista(respuesta, ['users', 'usuarios']);
        estado.usuariosTotal = Number(meta.total) || 0;
        estado.usuariosTotalPaginas = Number(meta.totalPages) || 0;

        // Si una baja dejó la página actual sin filas, vuelve a la última.
        if (estado.usuariosPagina > estado.usuariosTotalPaginas && estado.usuariosTotalPaginas > 0) {
          estado.usuariosPagina = estado.usuariosTotalPaginas;
          return cargarUsuarios();
        }

        if (!estado.usuariosBusqueda && !estado.usuariosRol) {
          actualizarTotalUsuarios(estado.usuariosTotal);
        }
        renderUsuarios();
        anunciar(
          estado.usuariosBusqueda || estado.usuariosRol
            ? `${estado.usuariosTotal} usuarios coinciden con la búsqueda o el filtro.`
            : `${estado.usuariosTotal} usuarios cargados.`
        );
      } catch (error) {
        if (secuencia !== estado.usuariosSecuencia) return;
        const mensaje = error?.message || 'No se pudieron cargar los usuarios.';
        ui.mostrarAlerta(errorEl, mensaje);
        ui.toast(mensaje, 'error');
        tbody.innerHTML = filaVacia(mensaje, true);
        if (contador) contador.textContent = 'No se pudieron cargar los usuarios.';
        if (paginacion) paginacion.hidden = true;
      }
    }

    /**
     * Total global de cuentas, independiente de la búsqueda y el filtro de la
     * tabla: usa meta.total de una consulta paginada de una fila.
     */
    async function cargarResumenUsuarios() {
      try {
        const respuesta = await api.get('/users?limit=1');
        actualizarTotalUsuarios(respuesta?.meta?.total);
      } catch {
        /* El panel sigue siendo usable aunque falle el resumen. */
      }
    }

    /**
     * Resumen global independiente de los filtros de la tabla. Usa dos
     * consultas paginadas de una fila: el total autoritativo está en meta.
     */
    async function cargarResumenLibros() {
      try {
        const [todos, leidos] = await Promise.all([
          api.get('/books?scope=all&limit=1'),
          api.get('/books?scope=all&status=leido&limit=1'),
        ]);
        actualizarResumenLibros(todos?.meta?.total, leidos?.meta?.total);
      } catch {
        /* El panel sigue siendo usable aunque falle el resumen. */
      }
    }

    function accionLibro(libro) {
      const id = ui.escapeHTML(libro.id);
      const titulo = ui.escapeHTML(libro.title || 'este libro');
      return (
        '<div class="tabla__acciones">' +
        `<a class="boton-icono boton-icono--sobre" href="edit-item.html?id=${encodeURIComponent(libro.id)}" aria-label="Editar ${titulo}" title="Editar libro">${ICONO_EDITAR}</a>` +
        `<button class="boton-icono boton-icono--sobre boton-icono--peligro" type="button" data-accion="eliminar-libro" data-id="${id}" aria-label="Eliminar ${titulo}" title="Eliminar libro">${ICONO_ELIMINAR}</button>` +
        '</div>'
      );
    }

    function renderLibros() {
      const total = estado.librosTotal;
      const paginas = Math.max(1, estado.librosTotalPaginas);
      const inicio = (estado.librosPagina - 1) * TAMANO_LIBROS;
      const visibles = estado.libros;

      if (estado.librosPagina > paginas && total > 0) {
        estado.librosPagina = paginas;
        cargarLibros();
        return;
      }

      if (!visibles.length) {
        tbodyLibros.innerHTML = filaVacia(
          estado.librosBusqueda || estado.librosEstado
            ? 'No hay libros que coincidan con la búsqueda o el filtro.'
            : 'Todavía no hay libros registrados.',
          false,
          8
        );
        if (librosContador) librosContador.textContent = '0 libros';
        if (librosPaginacion) librosPaginacion.hidden = true;
        return;
      }

      tbodyLibros.innerHTML = visibles
        .map((libro) => {
          const titulo = ui.escapeHTML(libro.title || 'Libro sin título');
          return (
            `<tr data-id="${ui.escapeHTML(libro.id)}">` +
            `<td class="tabla__id">${ui.escapeHTML(libro.id)}</td>` +
            `<td><a class="enlace" href="edit-item.html?id=${encodeURIComponent(libro.id)}">${titulo}</a></td>` +
            `<td>${ui.escapeHTML(libro.author || '—')}</td>` +
            `<td class="tabla__correo">${ui.escapeHTML(libro.owner_name || '—')}</td>` +
            `<td>${ui.badgeEstado(libro.status)}</td>` +
            `<td>${ui.formatearRating(libro.rating)}</td>` +
            `<td>${ui.formatearFecha(libro.updated_at)}</td>` +
            `<td>${accionLibro(libro)}</td>` +
            '</tr>'
          );
        })
        .join('');

      if (librosContador) {
        librosContador.textContent = `Mostrando ${inicio + 1}–${inicio + visibles.length} de ${total} ${total === 1 ? 'libro' : 'libros'}`;
      }
      if (librosPaginacion) librosPaginacion.hidden = total <= 0;
      if (librosAnterior) librosAnterior.disabled = estado.librosPagina <= 1;
      if (librosSiguiente) librosSiguiente.disabled = estado.librosPagina >= paginas;
      if (librosIndicador) librosIndicador.textContent = `Página ${estado.librosPagina} de ${paginas}`;
    }

    async function cargarLibros() {
      if (!tbodyLibros) return;
      estado.cargandoLibros = true;
      const secuencia = ++estado.librosSecuencia;

      tbodyLibros.innerHTML = ui.skeleton('tabla', TAMANO_LIBROS);
      if (librosPaginacion) librosPaginacion.hidden = true;

      const parametros = new URLSearchParams({
        scope: 'all',
        page: String(estado.librosPagina),
        limit: String(TAMANO_LIBROS),
      });
      if (estado.librosBusqueda) parametros.set('search', estado.librosBusqueda);
      if (estado.librosEstado) parametros.set('status', estado.librosEstado);

      try {
        const respuesta = await api.get(`/books?${parametros.toString()}`);
        if (secuencia !== estado.librosSecuencia) return;

        const meta = respuesta?.meta || {};
        estado.libros = main.normalizarLista(respuesta);
        estado.librosTotal = Number(meta.total) || 0;
        estado.librosTotalPaginas = Number(meta.totalPages) || 0;
        renderLibros();
        anunciar(`${estado.librosTotal} libros en el catálogo.`);
      } catch (error) {
        if (secuencia !== estado.librosSecuencia) return;
        const mensaje = error?.message || 'No se pudieron cargar los libros.';
        ui.mostrarAlerta(errorEl, mensaje);
        ui.toast(mensaje, 'error');
        tbodyLibros.innerHTML = filaVacia(mensaje, true, 8);
        if (librosContador) librosContador.textContent = 'No se pudo cargar el catálogo.';
        if (librosPaginacion) librosPaginacion.hidden = true;
      } finally {
        if (secuencia === estado.librosSecuencia) estado.cargandoLibros = false;
      }
    }

    function irAPaginaLibros(destino) {
      const paginas = Math.max(1, estado.librosTotalPaginas);
      const pagina = Math.min(Math.max(1, destino), paginas);
      if (pagina === estado.librosPagina) return;
      estado.librosPagina = pagina;
      cargarLibros();
    }

    async function cambiarRol(select) {
      const id = select.dataset.id;
      const rolAnterior = select.dataset.rolActual;
      const rolNuevo = select.value;
      if (rolNuevo === rolAnterior) return;

      const usuario = estado.usuarios.find((item) => String(item.id) === String(id));
      const nombre = usuario?.name || 'este usuario';
      const confirmado = await ui.confirmar({
        titulo: 'Cambiar rol',
        mensaje: `¿Quieres cambiar el rol de ${nombre} a ${ETIQUETAS_ROL[rolNuevo] || rolNuevo}?`,
        textoOk: 'Cambiar rol',
      });
      if (!confirmado) {
        select.value = rolAnterior;
        return;
      }

      select.disabled = true;
      select.setAttribute('aria-busy', 'true');
      try {
        await api.put(`/users/${encodeURIComponent(id)}/role`, { role: rolNuevo });
        ui.toast(`Rol de ${nombre} actualizado a ${ETIQUETAS_ROL[rolNuevo] || rolNuevo}.`, 'exito');
        anunciar(`Rol actualizado para ${nombre}.`);
        // Recarga la página actual: si hay filtro por rol, la fila puede salir
        // de la lista, y el servidor sigue siendo la fuente de verdad.
        await cargarUsuarios();
      } catch (error) {
        select.value = rolAnterior;
        const mensaje = error?.message || 'No se pudo actualizar el rol.';
        ui.mostrarAlerta(errorEl, mensaje);
        ui.toast(mensaje, 'error');
      } finally {
        select.disabled = false;
        select.removeAttribute('aria-busy');
      }
    }

    async function eliminarUsuario(id, boton) {
      const usuario = estado.usuarios.find((item) => String(item.id) === String(id));
      const nombre = usuario?.name || 'este usuario';
      const confirmado = await ui.confirmar({
        titulo: 'Eliminar usuario',
        mensaje: `¿Quieres eliminar la cuenta de ${nombre}? Todos sus libros se eliminarán y esta acción no se puede deshacer.`,
        textoOk: 'Eliminar cuenta',
        textoCancelar: 'Conservar',
        peligro: true,
      });
      if (!confirmado) return;

      ui.setLoading(boton, true);
      try {
        await api.del(`/users/${encodeURIComponent(id)}`);
        ui.setLoading(boton, false);
        ui.toast(`Se eliminó la cuenta de ${nombre}.`, 'exito');
        anunciar(`Usuario ${nombre} eliminado.`);
        cargarResumenUsuarios();
        cargarResumenLibros();
        cargarLibros();
        // Recarga la página actual; si quedó vacía, cargarUsuarios vuelve a la
        // última página disponible.
        await cargarUsuarios();
      } catch (error) {
        ui.setLoading(boton, false);
        const mensaje = error?.message || 'No se pudo eliminar el usuario.';
        ui.mostrarAlerta(errorEl, mensaje);
        ui.toast(mensaje, 'error');
      }
    }

    async function eliminarLibro(id, boton) {
      const libro = estado.libros.find((item) => String(item.id) === String(id));
      const titulo = libro?.title || 'este libro';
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
        ui.toast('Libro eliminado del catálogo.', 'exito');
        anunciar(`Libro «${titulo}» eliminado.`);
        await cargarLibros();
        cargarResumenLibros();
      } catch (error) {
        ui.setLoading(boton, false);
        const mensaje = error?.message || 'No se pudo eliminar el libro.';
        ui.mostrarAlerta(errorEl, mensaje);
        ui.toast(mensaje, 'error');
      }
    }

    tbody.addEventListener('change', (evento) => {
      const select = evento.target.closest('select[data-accion="rol"]');
      if (select) cambiarRol(select);
    });

    tbody.addEventListener('click', (evento) => {
      const eliminar = evento.target.closest('[data-accion="eliminar"]');
      if (eliminar) {
        eliminarUsuario(eliminar.dataset.id, eliminar);
        return;
      }
      if (evento.target.closest('[data-empty-action]')) cargarUsuarios();
    });

    if (tbodyLibros) {
      tbodyLibros.addEventListener('click', (evento) => {
        const eliminar = evento.target.closest('[data-accion="eliminar-libro"]');
        if (eliminar) {
          eliminarLibro(eliminar.dataset.id, eliminar);
          return;
        }
        if (evento.target.closest('[data-empty-action]')) cargarLibros();
      });
    }

    function irAPaginaUsuarios(destino) {
      const paginas = Math.max(1, estado.usuariosTotalPaginas);
      const pagina = Math.min(Math.max(1, destino), paginas);
      if (pagina === estado.usuariosPagina) return;
      estado.usuariosPagina = pagina;
      cargarUsuarios();
    }

    if (botonAnterior) {
      botonAnterior.addEventListener('click', () => irAPaginaUsuarios(estado.usuariosPagina - 1));
    }
    if (botonSiguiente) {
      botonSiguiente.addEventListener('click', () => irAPaginaUsuarios(estado.usuariosPagina + 1));
    }

    if (entradaUsuarios) {
      entradaUsuarios.addEventListener('input', () => {
        estado.usuariosBusqueda = entradaUsuarios.value.trim();
        window.clearTimeout(temporizadorUsuarios);
        temporizadorUsuarios = window.setTimeout(() => {
          estado.usuariosPagina = 1;
          cargarUsuarios();
        }, 300);
      });
    }

    if (filtroUsuarios) {
      filtroUsuarios.addEventListener('change', () => {
        estado.usuariosRol = filtroUsuarios.value;
        estado.usuariosPagina = 1;
        cargarUsuarios();
      });
    }

    if (librosAnterior) {
      librosAnterior.addEventListener('click', () => irAPaginaLibros(estado.librosPagina - 1));
    }
    if (librosSiguiente) {
      librosSiguiente.addEventListener('click', () => irAPaginaLibros(estado.librosPagina + 1));
    }

    if (entradaLibros) {
      entradaLibros.addEventListener('input', () => {
        estado.librosBusqueda = entradaLibros.value.trim();
        window.clearTimeout(temporizadorLibros);
        temporizadorLibros = window.setTimeout(() => {
          estado.librosPagina = 1;
          cargarLibros();
        }, 300);
      });
    }

    if (filtroLibros) {
      filtroLibros.addEventListener('change', () => {
        estado.librosEstado = filtroLibros.value;
        estado.librosPagina = 1;
        cargarLibros();
      });
    }

    requireSession().then((usuario) => {
      if (!usuario) return;
      estado.usuarioActual = usuario;
      if (usuario.role !== 'admin') {
        ui.mostrarAlerta(errorEl, 'Acceso solo para administradores. Serás redirigido a tu biblioteca.');
        ui.toast('No tienes permisos para ver el panel de administración.', 'error');
        window.setTimeout(() => window.location.assign('dashboard.html'), 2600);
        return;
      }
      Promise.all([cargarUsuarios(), cargarResumenUsuarios(), cargarResumenLibros(), cargarLibros()]);
    });
  }

  if (document.getElementById('users-table')) iniciarAdmin();
})();
