/* ============================================================
   admin.js — Panel de administración
   Tabla paginada, cambios de rol y bajas con confirmación.
   ============================================================ */
(function () {
  'use strict';

  const TAMANO_PAGINA = 8;
  const ETIQUETAS_ROL = { admin: 'Administrador', user: 'Usuario', visitante: 'Visitante' };
  const CLASES_ROL = { admin: 'insignia--admin', user: 'insignia--usuario', visitante: 'insignia--visitante' };

  function iniciarAdmin() {
    const tbody = document.getElementById('users-table');
    if (!tbody) return;

    const estado = {
      usuarios: [],
      libros: [],
      pagina: 1,
      usuarioActual: null,
      cargando: false,
    };

    const errorEl = document.getElementById('admin-error');
    const feedback = document.getElementById('admin-feedback');
    const paginacion = document.getElementById('paginacion-usuarios');
    const botonAnterior = document.getElementById('usuarios-anterior');
    const botonSiguiente = document.getElementById('usuarios-siguiente');
    const indicador = document.getElementById('usuarios-indicador');
    const contador = document.getElementById('usuarios-contador');

    function anunciar(mensaje) {
      if (feedback) feedback.textContent = mensaje;
    }

    function filaVacia(mensaje, conAccion) {
      return (
        '<tr><td colspan="6">' +
        ui.emptyState({
          titulo: conAccion ? 'No se pudieron cargar los usuarios' : 'Sin usuarios',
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
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true" focusable="false">' +
        '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/>' +
        '</svg></button></div>'
      );
    }

    function render() {
      const total = estado.usuarios.length;
      const paginas = Math.max(1, Math.ceil(total / TAMANO_PAGINA));
      estado.pagina = Math.min(Math.max(1, estado.pagina), paginas);
      const inicio = (estado.pagina - 1) * TAMANO_PAGINA;
      const visibles = estado.usuarios.slice(inicio, inicio + TAMANO_PAGINA);

      if (contador) {
        contador.textContent = total
          ? `Mostrando ${inicio + 1}–${inicio + visibles.length} de ${total} ${total === 1 ? 'usuario' : 'usuarios'}`
          : '0 usuarios';
      }

      if (!visibles.length) {
        tbody.innerHTML = filaVacia('Todavía no hay cuentas registradas.', false);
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
      if (botonAnterior) botonAnterior.disabled = estado.pagina <= 1;
      if (botonSiguiente) botonSiguiente.disabled = estado.pagina >= paginas;
      if (indicador) indicador.textContent = `Página ${estado.pagina} de ${paginas}`;
    }

    function actualizarEstadisticas(libros) {
      const totalUsuarios = document.getElementById('admin-total-users');
      const totalLibros = document.getElementById('admin-total-books');
      const totalLeidos = document.getElementById('admin-total-leidos');
      if (totalUsuarios) totalUsuarios.textContent = String(estado.usuarios.length);
      if (totalLibros) totalLibros.textContent = String(libros.length);
      if (totalLeidos) totalLeidos.textContent = String(libros.filter((libro) => libro.status === 'leido').length);
    }

    async function cargar() {
      if (estado.cargando) return;
      estado.cargando = true;
      ui.ocultarAlerta(errorEl);
      tbody.innerHTML = ui.skeleton('tabla', 6);
      if (paginacion) paginacion.hidden = true;

      try {
        const [respuestaUsuarios, respuestaLibros] = await Promise.all([
          api.get('/users'),
          api.get('/books?all=true'),
        ]);
        estado.usuarios = main.normalizarLista(respuestaUsuarios, ['users', 'usuarios']);
        estado.libros = main.normalizarLista(respuestaLibros);
        actualizarEstadisticas(estado.libros);
        render();
        anunciar(`${estado.usuarios.length} usuarios cargados.`);
      } catch (error) {
        const mensaje = error?.message || 'No se pudieron cargar los datos del panel.';
        ui.mostrarAlerta(errorEl, mensaje);
        ui.toast(mensaje, 'error');
        tbody.innerHTML = filaVacia(mensaje, true);
        if (paginacion) paginacion.hidden = true;
      } finally {
        estado.cargando = false;
      }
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
        if (usuario) usuario.role = rolNuevo;
        select.dataset.rolActual = rolNuevo;
        const insignia = select.closest('tr')?.querySelector('.insignia');
        if (insignia) {
          insignia.className = `insignia ${CLASES_ROL[rolNuevo] || 'insignia--usuario'}`;
          insignia.textContent = ETIQUETAS_ROL[rolNuevo] || rolNuevo;
        }
        ui.toast(`Rol de ${nombre} actualizado a ${ETIQUETAS_ROL[rolNuevo] || rolNuevo}.`, 'exito');
        anunciar(`Rol actualizado para ${nombre}.`);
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
        estado.usuarios = estado.usuarios.filter((item) => String(item.id) !== String(id));
        estado.libros = estado.libros.filter((libro) => String(libro.user_id) !== String(id));
        const paginas = Math.max(1, Math.ceil(estado.usuarios.length / TAMANO_PAGINA));
        if (estado.pagina > paginas) estado.pagina = paginas;
        render();
        actualizarEstadisticas(estado.libros);
        ui.toast(`Se eliminó la cuenta de ${nombre}.`, 'exito');
        anunciar(`Usuario ${nombre} eliminado.`);
      } catch (error) {
        ui.setLoading(boton, false);
        const mensaje = error?.message || 'No se pudo eliminar el usuario.';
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
      if (evento.target.closest('[data-empty-action]')) cargar();
    });

    if (botonAnterior) {
      botonAnterior.addEventListener('click', () => {
        if (estado.pagina > 1) {
          estado.pagina -= 1;
          render();
        }
      });
    }
    if (botonSiguiente) {
      botonSiguiente.addEventListener('click', () => {
        const paginas = Math.max(1, Math.ceil(estado.usuarios.length / TAMANO_PAGINA));
        if (estado.pagina < paginas) {
          estado.pagina += 1;
          render();
        }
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
      cargar();
    });
  }

  if (document.getElementById('users-table')) iniciarAdmin();
})();
