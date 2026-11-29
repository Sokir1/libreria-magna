/* ============================================================
   profile.js — Perfil y preferencias de lectura
   Preferencias locales con validación por campo accesible.
   ============================================================ */
(function () {
  'use strict';

  const CLAVE_META = 'metaLectura';
  const CLAVE_PAGINA = 'librosPorPagina';
  const TAMANOS = [6, 8, 12];

  function leerNumero(clave, alternativo) {
    try {
      const valor = Number(localStorage.getItem(clave));
      return Number.isFinite(valor) && valor > 0 ? valor : alternativo;
    } catch {
      return alternativo;
    }
  }

  function guardar(clave, valor) {
    try {
      localStorage.setItem(clave, String(valor));
      return true;
    } catch {
      return false;
    }
  }

  function eliminar(clave) {
    try {
      localStorage.removeItem(clave);
    } catch {
      /* Sin almacenamiento: no hay nada que eliminar. */
    }
  }

  function iniciarPerfil() {
    const nombre = document.getElementById('user-name');
    if (!nombre) return;

    const errorEl = document.getElementById('profile-error');
    const meta = document.getElementById('meta-lectura');
    const pagina = document.getElementById('libros-por-pagina');
    const errorMeta = document.getElementById('meta-lectura-error');
    const errorPagina = document.getElementById('libros-por-pagina-error');
    const formulario = document.getElementById('preferences-form');
    const boton = document.getElementById('btn-preferencias');
    const progreso = document.getElementById('meta-progreso');
    const progresoTexto = document.getElementById('meta-progreso-texto');
    let leidosActuales = 0;

    function actualizarProgreso() {
      const objetivo = Number(meta?.value);
      if (!progreso || !progresoTexto) return;
      if (!Number.isFinite(objetivo) || objetivo <= 0) {
        progreso.hidden = true;
        progresoTexto.hidden = true;
        return;
      }
      progreso.hidden = false;
      progresoTexto.hidden = false;
      progreso.max = objetivo;
      progreso.value = Math.min(objetivo, leidosActuales);
      const porcentaje = Math.round((Math.min(objetivo, leidosActuales) / objetivo) * 100);
      progreso.setAttribute(
        'aria-label',
        `Avance de la meta de lectura: ${Math.min(objetivo, leidosActuales)} de ${objetivo} libros (${porcentaje} %).`
      );
      progresoTexto.textContent = `${leidosActuales} de ${objetivo} libros leídos · ${porcentaje} %`;
    }

    function cargarPreferencias() {
      if (meta) {
        const objetivo = leerNumero(CLAVE_META, 0);
        meta.value = objetivo > 0 ? String(objetivo) : '';
      }
      if (pagina) {
        const tamano = leerNumero(CLAVE_PAGINA, 8);
        pagina.value = TAMANOS.includes(tamano) ? String(tamano) : '8';
      }
      actualizarProgreso();
    }

    function validarMeta() {
      const valor = meta?.value.trim() || '';
      if (!valor) {
        ui.limpiarErrorCampo(meta, 'meta-lectura-error');
        if (errorMeta) {
          errorMeta.textContent = '';
          errorMeta.hidden = true;
        }
        return true;
      }
      const numero = Number(valor);
      if (!Number.isInteger(numero) || numero < 1 || numero > 500) {
        ui.marcarErrorCampo(meta, 'Ingresa un número entero entre 1 y 500, o deja el campo vacío.', 'meta-lectura-error');
        return false;
      }
      ui.limpiarErrorCampo(meta, 'meta-lectura-error');
      if (errorMeta) {
        errorMeta.textContent = '';
        errorMeta.hidden = true;
      }
      return true;
    }

    function validarPagina() {
      const valor = pagina?.value || '';
      if (!TAMANOS.includes(Number(valor))) {
        ui.marcarErrorCampo(pagina, 'Selecciona una cantidad válida de libros por página.', 'libros-por-pagina-error');
        return false;
      }
      ui.limpiarErrorCampo(pagina, 'libros-por-pagina-error');
      if (errorPagina) {
        errorPagina.textContent = '';
        errorPagina.hidden = true;
      }
      return true;
    }

    if (meta) {
      meta.addEventListener('input', () => {
        ui.limpiarErrorCampo(meta, 'meta-lectura-error');
        actualizarProgreso();
      });
      meta.addEventListener('blur', validarMeta);
    }
    if (pagina) {
      pagina.addEventListener('change', () => {
        validarPagina();
      });
    }

    if (formulario) {
      formulario.addEventListener('submit', (evento) => {
        evento.preventDefault();
        ui.ocultarAlerta(errorEl);
        const metaValida = validarMeta();
        const paginaValida = validarPagina();
        if (!metaValida || !paginaValida) {
          ui.enfocarPrimerError(formulario);
          return;
        }

        ui.setLoading(boton, true);
        const objetivo = Number(meta?.value);
        const guardadoPagina = guardar(CLAVE_PAGINA, pagina?.value || '8');
        let guardadoMeta = true;
        if (Number.isInteger(objetivo) && objetivo > 0) {
          guardadoMeta = guardar(CLAVE_META, objetivo);
        } else {
          eliminar(CLAVE_META);
        }

        if (!guardadoPagina || !guardadoMeta) {
          ui.mostrarAlerta(errorEl, 'El navegador no permite guardar preferencias en este dispositivo.');
          ui.toast('No se pudieron guardar las preferencias en este navegador.', 'error');
        } else {
          actualizarProgreso();
          ui.toast('Preferencias guardadas.', 'exito');
        }
        ui.setLoading(boton, false);
      });
    }

    const botonSalir = document.getElementById('btn-logout');
    if (botonSalir) {
      botonSalir.addEventListener('click', () => window.logout());
    }

    requireSession().then(async (usuario) => {
      if (!usuario) return;
      nombre.textContent = usuario.name || 'Sin nombre';
      const correo = document.getElementById('user-email');
      if (correo) correo.textContent = usuario.email || '—';
      const rol = document.getElementById('user-role');
      if (rol) {
        const etiquetas = { admin: 'Administrador', user: 'Usuario', visitante: 'Visitante' };
        const clases = { admin: 'insignia--admin', user: 'insignia--usuario', visitante: 'insignia--visitante' };
        rol.textContent = etiquetas[usuario.role] || 'Usuario';
        rol.className = `insignia ${clases[usuario.role] || 'insignia--usuario'}`;
      }
      const avatar = document.getElementById('user-avatar');
      if (avatar) avatar.textContent = (usuario.name || 'L').trim().charAt(0).toUpperCase();
      const desde = document.getElementById('user-since');
      if (desde) {
        if (usuario.created_at) {
          desde.textContent = `Miembro desde ${ui.formatearFecha(usuario.created_at)}`;
          desde.hidden = false;
        } else {
          desde.hidden = true;
        }
      }

      cargarPreferencias();

      try {
        const respuesta = await api.get('/books/stats');
        const stats = respuesta?.stats || {};
        const byStatus = stats.byStatus || {};
        leidosActuales = Number(byStatus.leido ?? stats.leidos) || 0;
        document.getElementById('profile-total').textContent = String(
          Number(stats.totalBooks ?? stats.total) || 0
        );
        document.getElementById('profile-leidos').textContent = String(leidosActuales);
        document.getElementById('profile-leyendo').textContent = String(
          Number(byStatus.leyendo ?? stats.leyendo) || 0
        );
        actualizarProgreso();
      } catch (error) {
        ui.mostrarAlerta(errorEl, error?.message || 'No se pudieron cargar tus estadísticas.');
        ui.toast(error?.message || 'No se pudieron cargar tus estadísticas.', 'error');
      }
    });
  }

  if (document.getElementById('preferences-form')) iniciarPerfil();
})();
