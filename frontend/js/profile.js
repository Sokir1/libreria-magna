/* ============================================================
   profile.js — Perfil, contraseña y preferencias de lectura
   Datos de la cuenta con validación alineada al backend y
   preferencias locales con validación por campo accesible.
   ============================================================ */
(function () {
  'use strict';

  const CLAVE_META = 'metaLectura';
  const CLAVE_PAGINA = 'librosPorPagina';
  const TAMANOS = [6, 8, 12];

  // Mismos límites que backend/schemas/auth.js.
  const NOMBRE_MIN = 2;
  const NOMBRE_MAX = 120;
  const AVATAR_MAX = 500;
  const PASSWORD_MIN = 8;
  const PASSWORD_MAX = 72;
  const RE_LETRA = /[A-Za-z]/;
  const RE_NUMERO = /[0-9]/;

  const MAPA_CAMPOS_PERFIL = {
    name: ['profile-name', 'profile-name-error'],
    avatar_url: ['profile-avatar', 'profile-avatar-error'],
  };
  const MAPA_CAMPOS_PASSWORD = {
    currentPassword: ['current-password', 'current-password-error'],
    newPassword: ['new-password', 'new-password-error'],
    confirmPassword: ['confirm-new-password', 'confirm-new-password-error'],
  };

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

  function inicialDe(nombre) {
    const limpio = String(nombre || '').trim();
    return limpio ? limpio.charAt(0).toUpperCase() : 'L';
  }

  /** Mismo mensaje y política que backend/schemas/auth.js (passwordRegistro). */
  function mensajePasswordNueva(valor) {
    if (valor.length < PASSWORD_MIN) {
      return `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres.`;
    }
    if (valor.length > PASSWORD_MAX) {
      return `La contraseña no puede superar los ${PASSWORD_MAX} caracteres.`;
    }
    if (!RE_LETRA.test(valor)) {
      return 'La contraseña debe incluir al menos una letra.';
    }
    if (!RE_NUMERO.test(valor)) {
      return 'La contraseña debe incluir al menos un número.';
    }
    return '';
  }

  function esUrlHttp(valor) {
    if (!/^https?:\/\//i.test(valor)) return false;
    try {
      const url = new URL(valor);
      return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
      return false;
    }
  }

  function marcarDetalles(detalles, mapa) {
    let marcado = false;
    for (const detalle of detalles) {
      const destino = mapa[detalle?.campo];
      if (!destino) continue;
      const campo = document.getElementById(destino[0]);
      if (!campo) continue;
      ui.marcarErrorCampo(campo, detalle.mensaje, destino[1]);
      marcado = true;
    }
    return marcado;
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
    const terminadosAnioEl = document.getElementById('profile-terminados-anio');
    const terminadosEtiqueta = document.getElementById('profile-terminados-etiqueta');
    const comparacionEl = document.getElementById('profile-anio-comparacion');
    const correoEl = document.getElementById('user-email');
    const rolEl = document.getElementById('user-role');
    const avatarEl = document.getElementById('user-avatar');
    const desdeEl = document.getElementById('user-since');

    const formularioPerfil = document.getElementById('profile-form');
    const campoNombre = document.getElementById('profile-name');
    const campoAvatar = document.getElementById('profile-avatar');
    const errorPerfil = document.getElementById('profile-form-error');
    const botonPerfil = document.getElementById('btn-profile');

    const formularioPassword = document.getElementById('password-form');
    const campoActual = document.getElementById('current-password');
    const campoNueva = document.getElementById('new-password');
    const campoConfirmacion = document.getElementById('confirm-new-password');
    const errorPassword = document.getElementById('password-form-error');
    const botonPassword = document.getElementById('btn-password');

    let leidosActuales = 0;
    let anioActual = new Date().getFullYear();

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
        `Avance de la meta anual: ${Math.min(objetivo, leidosActuales)} de ${objetivo} libros terminados en ${anioActual} (${porcentaje} %).`
      );
      progresoTexto.textContent = `${leidosActuales} de ${objetivo} libros terminados en ${anioActual} · ${porcentaje} %`;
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

    /* ---------- Datos de la cuenta ---------- */
    function mostrarAvatar(usuario) {
      if (!avatarEl) return;
      const src = ui.urlSegura(usuario?.avatar_url);
      avatarEl.textContent = '';
      if (src) {
        const imagen = document.createElement('img');
        // La CSP solo permite `img-src 'self' data:`: una URL externa (por
        // ejemplo, un avatar de Google) puede no cargar. Si falla, caemos a la
        // inicial sin dejar el ícono roto. `{ once: true }` evita reentradas y
        // cada render crea un `<img>` nuevo.
        imagen.addEventListener(
          'error',
          () => {
            avatarEl.textContent = inicialDe(usuario?.name);
            avatarEl.classList.remove('perfil__avatar--imagen');
          },
          { once: true }
        );
        imagen.src = src;
        imagen.alt = '';
        imagen.decoding = 'async';
        avatarEl.appendChild(imagen);
        avatarEl.classList.add('perfil__avatar--imagen');
      } else {
        avatarEl.textContent = inicialDe(usuario?.name);
        avatarEl.classList.remove('perfil__avatar--imagen');
      }
    }

    function pintarUsuario(usuario) {
      if (!usuario) return;
      nombre.textContent = usuario.name || 'Sin nombre';
      if (correoEl) correoEl.textContent = usuario.email || '—';

      if (rolEl) {
        const etiquetas = { admin: 'Administrador', user: 'Usuario', visitante: 'Visitante' };
        const clases = {
          admin: 'insignia--admin',
          user: 'insignia--usuario',
          visitante: 'insignia--visitante',
        };
        rolEl.textContent = etiquetas[usuario.role] || 'Usuario';
        rolEl.className = `insignia ${clases[usuario.role] || 'insignia--usuario'}`;
      }

      mostrarAvatar(usuario);

      if (desdeEl) {
        if (usuario.created_at) {
          desdeEl.textContent = `Miembro desde ${ui.formatearFecha(usuario.created_at)}`;
          desdeEl.hidden = false;
        } else {
          desdeEl.hidden = true;
        }
      }

      if (campoNombre) campoNombre.value = usuario.name || '';
      if (campoAvatar) campoAvatar.value = usuario.avatar_url || '';

      const navNombre = document.querySelector('#navbar .usuario__nombre');
      if (navNombre) navNombre.textContent = usuario.name || 'Mi perfil';
      const navAvatar = document.querySelector('#navbar .usuario__avatar');
      if (navAvatar) navAvatar.textContent = inicialDe(usuario.name);
    }

    function validarPerfilNombre() {
      const valor = campoNombre?.value.trim() || '';
      if (valor.length < NOMBRE_MIN || valor.length > NOMBRE_MAX) {
        ui.marcarErrorCampo(
          campoNombre,
          `Ingresá un nombre de entre ${NOMBRE_MIN} y ${NOMBRE_MAX} caracteres.`,
          'profile-name-error'
        );
        return false;
      }
      ui.limpiarErrorCampo(campoNombre, 'profile-name-error');
      return true;
    }

    function validarPerfilAvatar() {
      const valor = campoAvatar?.value.trim() || '';
      if (valor && (valor.length > AVATAR_MAX || !esUrlHttp(valor))) {
        ui.marcarErrorCampo(
          campoAvatar,
          `Ingresá una URL http(s) de hasta ${AVATAR_MAX} caracteres, o dejá el campo vacío.`,
          'profile-avatar-error'
        );
        return false;
      }
      ui.limpiarErrorCampo(campoAvatar, 'profile-avatar-error');
      return true;
    }

    function conectarPerfil() {
      if (campoNombre) {
        campoNombre.addEventListener('input', () => ui.limpiarErrorCampo(campoNombre, 'profile-name-error'));
        campoNombre.addEventListener('blur', validarPerfilNombre);
      }
      if (campoAvatar) {
        campoAvatar.addEventListener('input', () =>
          ui.limpiarErrorCampo(campoAvatar, 'profile-avatar-error')
        );
        campoAvatar.addEventListener('blur', validarPerfilAvatar);
      }

      if (!formularioPerfil) return;
      formularioPerfil.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        ui.ocultarAlerta(errorPerfil);

        const nombreValido = validarPerfilNombre();
        const avatarValido = validarPerfilAvatar();
        if (!nombreValido || !avatarValido) {
          ui.enfocarPrimerError(formularioPerfil);
          return;
        }

        const cuerpo = { name: campoNombre.value.trim() };
        if (campoAvatar) cuerpo.avatar_url = campoAvatar.value.trim();

        ui.setLoading(botonPerfil, true);
        try {
          const datos = await api.put('/auth/profile', cuerpo);
          pintarUsuario(datos?.user);
          ui.toast(datos?.message || 'Perfil actualizado.', 'exito');
        } catch (error) {
          const detalles = Array.isArray(error?.detalles) ? error.detalles : [];
          const marcado = marcarDetalles(detalles, MAPA_CAMPOS_PERFIL);
          ui.mostrarAlerta(
            errorPerfil,
            marcado ? 'Revisá los datos marcados.' : error?.message || 'No se pudo actualizar el perfil.'
          );
          if (marcado) ui.enfocarPrimerError(formularioPerfil);
        } finally {
          ui.setLoading(botonPerfil, false);
        }
      });
    }

    /* ---------- Cambio de contraseña ---------- */
    function validarPasswordActual() {
      if (!campoActual?.value) {
        ui.marcarErrorCampo(campoActual, 'Ingresá tu contraseña actual.', 'current-password-error');
        return false;
      }
      ui.limpiarErrorCampo(campoActual, 'current-password-error');
      return true;
    }

    function validarPasswordNueva() {
      const mensaje = mensajePasswordNueva(campoNueva?.value || '');
      if (mensaje) {
        ui.marcarErrorCampo(campoNueva, mensaje, 'new-password-error');
        return false;
      }
      ui.limpiarErrorCampo(campoNueva, 'new-password-error');
      return true;
    }

    function validarPasswordConfirmacion() {
      const confirmacion = campoConfirmacion?.value || '';
      if (!confirmacion || confirmacion !== (campoNueva?.value || '')) {
        ui.marcarErrorCampo(campoConfirmacion, 'Las contraseñas no coinciden.', 'confirm-new-password-error');
        return false;
      }
      ui.limpiarErrorCampo(campoConfirmacion, 'confirm-new-password-error');
      return true;
    }

    function conectarPassword() {
      if (campoActual) {
        campoActual.addEventListener('input', () =>
          ui.limpiarErrorCampo(campoActual, 'current-password-error')
        );
        campoActual.addEventListener('blur', validarPasswordActual);
      }
      if (campoNueva) {
        campoNueva.addEventListener('input', () => {
          ui.limpiarErrorCampo(campoNueva, 'new-password-error');
          if (campoConfirmacion?.value) validarPasswordConfirmacion();
        });
        campoNueva.addEventListener('blur', validarPasswordNueva);
      }
      if (campoConfirmacion) {
        campoConfirmacion.addEventListener('input', () =>
          ui.limpiarErrorCampo(campoConfirmacion, 'confirm-new-password-error')
        );
        campoConfirmacion.addEventListener('blur', validarPasswordConfirmacion);
      }

      if (!formularioPassword) return;
      formularioPassword.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        ui.ocultarAlerta(errorPassword);

        const actualValida = validarPasswordActual();
        const nuevaValida = validarPasswordNueva();
        const confirmacionValida = validarPasswordConfirmacion();
        if (!actualValida || !nuevaValida || !confirmacionValida) {
          ui.enfocarPrimerError(formularioPassword);
          return;
        }

        ui.setLoading(botonPassword, true);
        try {
          await api.put(
            '/auth/password',
            {
              currentPassword: campoActual.value,
              newPassword: campoNueva.value,
              confirmPassword: campoConfirmacion.value,
            },
            { permitir401: true }
          );
          formularioPassword.reset();
          ui.limpiarErrorCampo(campoActual, 'current-password-error');
          ui.limpiarErrorCampo(campoNueva, 'new-password-error');
          ui.limpiarErrorCampo(campoConfirmacion, 'confirm-new-password-error');
          ui.toast('Contraseña actualizada. Tu sesión se renovó.', 'exito');
        } catch (error) {
          const mensaje = error?.message || 'No se pudo cambiar la contraseña.';
          const detalles = Array.isArray(error?.detalles) ? error.detalles : [];
          let marcado = marcarDetalles(detalles, MAPA_CAMPOS_PASSWORD);
          if (!marcado && error?.status === 400) {
            ui.marcarErrorCampo(campoActual, mensaje, 'current-password-error');
            marcado = true;
          }
          ui.mostrarAlerta(
            errorPassword,
            marcado && !/contraseña actual/i.test(mensaje) ? 'Revisá los datos marcados.' : mensaje
          );
          if (marcado) ui.enfocarPrimerError(formularioPassword);
        } finally {
          ui.setLoading(botonPassword, false);
        }
      });
    }

    /* ---------- Preferencias ---------- */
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
        ui.marcarErrorCampo(
          meta,
          'Ingresa un número entero entre 1 y 500, o deja el campo vacío.',
          'meta-lectura-error'
        );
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
        ui.marcarErrorCampo(
          pagina,
          'Selecciona una cantidad válida de libros por página.',
          'libros-por-pagina-error'
        );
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

    conectarPerfil();
    conectarPassword();

    requireSession().then(async (usuario) => {
      if (!usuario) return;
      pintarUsuario(usuario);
      cargarPreferencias();

      try {
        const respuesta = await api.get('/books/stats');
        const stats = respuesta?.stats || {};
        const byStatus = stats.byStatus || {};
        const leidosHistoricos = Number(byStatus.leido ?? stats.leidos) || 0;
        const temporal = stats.temporal || {};
        const comparacion = temporal.yearComparison || null;

        anioActual = Number(temporal.currentYear) || anioActual;
        // La meta es anual: cuenta solo los libros con finished_at del año
        // en curso, no el histórico de status = 'leido'.
        leidosActuales = comparacion ? Number(comparacion.completedThisYear) || 0 : leidosHistoricos;

        document.getElementById('profile-total').textContent = String(
          Number(stats.totalBooks ?? stats.total) || 0
        );
        document.getElementById('profile-leidos').textContent = String(leidosHistoricos);
        document.getElementById('profile-leyendo').textContent = String(
          Number(byStatus.leyendo ?? stats.leyendo) || 0
        );

        if (terminadosAnioEl) {
          terminadosAnioEl.textContent = comparacion
            ? String(Number(comparacion.completedThisYear) || 0)
            : '—';
        }
        if (terminadosEtiqueta) terminadosEtiqueta.textContent = `Terminados ${anioActual}`;

        if (comparacionEl && comparacion) {
          const anteriores = Number(comparacion.completedLastYear) || 0;
          const delta = Number(comparacion.delta);
          const diferencia = Number.isFinite(delta) ? delta : leidosActuales - anteriores;
          const signo = diferencia > 0 ? `+${diferencia}` : String(diferencia);
          const comparacionTexto =
            diferencia === 0
              ? `igual que ${anioActual - 1} (${anteriores})`
              : `${signo} respecto a ${anioActual - 1} (${anteriores})`;
          comparacionEl.textContent =
            `${leidosActuales} ${leidosActuales === 1 ? 'terminado' : 'terminados'} en ${anioActual} · ` +
            comparacionTexto;
          comparacionEl.hidden = false;
        }

        actualizarProgreso();
      } catch (error) {
        ui.mostrarAlerta(errorEl, error?.message || 'No se pudieron cargar tus estadísticas.');
        ui.toast(error?.message || 'No se pudieron cargar tus estadísticas.', 'error');
      }
    });
  }

  if (document.getElementById('preferences-form')) iniciarPerfil();
})();
