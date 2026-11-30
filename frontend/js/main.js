/* ============================================================
   main.js — Shell de la aplicación
   Navegación, footer, tema claro/oscuro y sesión compartida.
   ============================================================ */
(function (global) {
  'use strict';

  const CLAVE_TEMA = 'tema';
  const PAGINAS = {
    inicio: 'index.html',
    dashboard: 'dashboard.html',
    catalogo: 'items.html',
    deseos: 'wishlist.html',
    crear: 'create-item.html',
    editar: 'edit-item.html',
    admin: 'admin.html',
    perfil: 'profile.html',
  };

  let controladorNavbar = null;
  let sesionActual = null;

  function paginaActual() {
    const partes = global.location.pathname.split('/');
    return partes[partes.length - 1] || 'index.html';
  }

  /* ---------- Tema ---------- */
  function temaActual() {
    return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  }

  function iconoTema(tema) {
    if (tema === 'dark') {
      return (
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true" focusable="false">' +
        '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.66 6.34l1.41-1.41"/>' +
        '</svg>'
      );
    }
    return (
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true" focusable="false">' +
      '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/>' +
      '</svg>'
    );
  }

  function actualizarBotonesTema() {
    const actual = temaActual();
    const proximo = actual === 'dark' ? 'light' : 'dark';
    const etiqueta = proximo === 'dark' ? 'Activar tema oscuro' : 'Activar tema claro';
    document.querySelectorAll('.js-tema').forEach((boton) => {
      boton.innerHTML = iconoTema(actual);
      boton.setAttribute('aria-label', etiqueta);
      boton.setAttribute('title', etiqueta);
    });
  }

  function aplicarTema(tema, persistir) {
    const normalizado = tema === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = normalizado;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', normalizado === 'dark' ? '#120c08' : '#f6efe3');
    if (persistir) {
      try {
        localStorage.setItem(CLAVE_TEMA, normalizado);
        localStorage.removeItem('darkMode');
      } catch {
        /* Sin almacenamiento: el tema funciona durante la sesión. */
      }
    }
    actualizarBotonesTema();
  }

  function anunciarTema(tema) {
    let region = document.getElementById('anuncio-tema');
    if (!region) {
      region = document.createElement('p');
      region.id = 'anuncio-tema';
      region.className = 'sr-only';
      region.setAttribute('aria-live', 'polite');
      document.body.appendChild(region);
    }
    region.textContent = `Tema ${tema === 'dark' ? 'oscuro' : 'claro'} activado.`;
  }

  function alternarTema() {
    const nuevo = temaActual() === 'dark' ? 'light' : 'dark';
    aplicarTema(nuevo, true);
    anunciarTema(nuevo);
  }

  function migrarPreferenciaAntigua() {
    try {
      if (localStorage.getItem(CLAVE_TEMA)) return;
      const anterior = localStorage.getItem('darkMode');
      if (anterior === 'true' || anterior === 'false') {
        localStorage.setItem(CLAVE_TEMA, anterior === 'true' ? 'dark' : 'light');
        localStorage.removeItem('darkMode');
      }
    } catch {
      /* Sin almacenamiento: se mantiene la preferencia del sistema. */
    }
  }

  function escucharPreferenciaDelSistema() {
    if (!global.matchMedia) return;
    const consulta = global.matchMedia('(prefers-color-scheme: dark)');
    const alCambiar = (evento) => {
      try {
        if (localStorage.getItem(CLAVE_TEMA)) return;
      } catch {
        /* Si no se puede leer, respetamos el sistema. */
      }
      aplicarTema(evento.matches ? 'dark' : 'light', false);
    };
    if (typeof consulta.addEventListener === 'function') consulta.addEventListener('change', alCambiar);
    else if (typeof consulta.addListener === 'function') consulta.addListener(alCambiar);
  }

  /* ---------- Utilidades de plantilla ---------- */
  function inicialDe(nombre) {
    const limpio = String(nombre || '').trim();
    return limpio ? limpio.charAt(0).toUpperCase() : 'L';
  }

  function urlActualConFiltros() {
    return `${global.location.pathname}${global.location.search}${global.location.hash}`;
  }

  function normalizarLista(respuesta, claves = []) {
    const candidatos = [
      respuesta?.data,
      respuesta?.data?.books,
      respuesta?.data?.usuarios,
      respuesta?.books,
      respuesta?.users,
      respuesta?.usuarios,
      respuesta?.items,
      ...claves.map((clave) => respuesta?.[clave]),
      respuesta,
    ];
    for (const candidato of candidatos) {
      if (Array.isArray(candidato)) return candidato;
    }
    return [];
  }

  function portadaHTML(libro, opciones = {}) {
    const titulo = String(libro?.title || 'Libro sin título');
    const fuente = ui.urlSegura(libro?.cover_url);
    const src = fuente || ui.PLACEHOLDER_PORTADA;
    const vacia = fuente ? '' : ' portada--vacia';
    const alt = fuente ? `Portada de ${titulo}` : `Portada no disponible para ${titulo}`;
    const altError = `Portada de ${titulo} no disponible`;
    const ancho = opciones.prioridad ? ' fetchpriority="high"' : '';
    return (
      `<figure class="portada${vacia}">` +
      `<img class="portada__imagen js-portada" src="${ui.escapeHTML(src)}" alt="${ui.escapeHTML(alt)}"` +
      ` decoding="async" data-alt-error="${ui.escapeHTML(altError)}"${ancho}>` +
      '</figure>'
    );
  }

  /* ---------- Sesión ---------- */
  async function requireSession() {
    try {
      const datos = await api.get('/auth/me');
      const usuario = datos && datos.user;
      if (!usuario) throw new api.ApiError('No hay una sesión activa.', { status: 401 });
      sesionActual = usuario;
      return usuario;
    } catch (error) {
      if (error?.status === 401) return null;
      if (error?.name === 'AbortError') return null;
      ui.toast('No se pudo verificar tu sesión. Revisa tu conexión.', 'error');
      return null;
    }
  }

  async function logout() {
    const confirmado = await ui.confirmar({
      titulo: 'Cerrar sesión',
      mensaje: '¿Quieres cerrar tu sesión en este dispositivo?',
      textoOk: 'Cerrar sesión',
      textoCancelar: 'Seguir aquí',
    });
    if (!confirmado) return;

    document.querySelectorAll('.js-logout').forEach((boton) => ui.setLoading(boton, true));
    try {
      await api.post('/auth/logout', undefined, { permitir401: true });
    } catch (error) {
      if (error?.status !== 401) {
        ui.toast('No se pudo cerrar la sesión en el servidor. Se cerrará en este dispositivo.', 'advertencia');
      }
    } finally {
      try {
        localStorage.removeItem('lm_usuario');
      } catch {
        /* Sin almacenamiento local no hay nada que limpiar. */
      }
      global.location.assign('login.html');
    }
  }

  /* ---------- Navbar ---------- */
  function marcaHTML() {
    return (
      '<a class="marca" href="index.html" aria-label="Librería Magna, ir al inicio">' +
      '<span class="marca__sello" aria-hidden="true">LM</span>' +
      '<span class="marca__nombre">Librería Magna</span>' +
      '</a>'
    );
  }

  function enlaceNav(href, texto) {
    const activo =
      paginaActual() === href || (href === PAGINAS.catalogo && paginaActual() === PAGINAS.editar);
    return `<li><a class="barra__enlace" href="${href}"${activo ? ' aria-current="page"' : ''}>${texto}</a></li>`;
  }

  function esqueletoNavbar() {
    return (
      '<nav class="barra" aria-label="Navegación principal">' +
      '<div class="barra__contenido">' +
      marcaHTML() +
      '<span class="barra__esqueleto" aria-hidden="true"></span>' +
      '</div></nav>'
    );
  }

  function renderNavbar() {
    const contenedor = document.getElementById('navbar');
    if (!contenedor) return;
    contenedor.innerHTML = esqueletoNavbar();

    if (controladorNavbar) controladorNavbar.abort();
    controladorNavbar = new AbortController();
    const { signal } = controladorNavbar;

    const preparar = (usuario) => {
      if (!contenedor.isConnected) return;
      const esAdmin = usuario?.role === 'admin';
      const pagina = paginaActual();
      const enlaces = usuario
        ? [
            enlaceNav(PAGINAS.dashboard, 'Mi biblioteca'),
            enlaceNav(PAGINAS.catalogo, 'Catálogo'),
            enlaceNav(PAGINAS.deseos, 'Lista de deseos'),
            enlaceNav(PAGINAS.crear, 'Agregar libro'),
            esAdmin ? enlaceNav(PAGINAS.admin, 'Administración') : '',
          ].join('')
        : '';

      const enlaceInvitado = [];
      if (pagina !== PAGINAS.inicio) {
        enlaceInvitado.push('<a class="boton boton--fantasma boton--chico" href="index.html">Inicio</a>');
      }
      if (pagina !== 'login.html') {
        enlaceInvitado.push('<a class="boton boton--fantasma boton--chico" href="login.html">Iniciar sesión</a>');
      }
      if (pagina !== 'register.html') {
        enlaceInvitado.push('<a class="boton boton--primario boton--chico" href="register.html">Crear cuenta</a>');
      }

      const acciones = usuario
        ? (
            '<a class="usuario" href="profile.html" aria-label="Ver mi perfil">' +
            `<span class="usuario__avatar" aria-hidden="true">${ui.escapeHTML(inicialDe(usuario.name))}</span>` +
            `<span class="usuario__nombre">${ui.escapeHTML(usuario.name || 'Mi perfil')}</span>` +
            '</a>' +
            '<button class="boton-icono js-logout" type="button" aria-label="Cerrar sesión" title="Cerrar sesión">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true" focusable="false">' +
            '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>' +
            '</svg></button>'
          )
        : enlaceInvitado.join('');

      contenedor.innerHTML =
        '<nav class="barra" aria-label="Navegación principal">' +
        '<div class="barra__contenido">' +
        marcaHTML() +
        '<button class="barra__toggle js-menu" type="button" aria-expanded="false" aria-controls="menu-principal" aria-label="Abrir menú de navegación">' +
        '<span class="barra__toggle-linea" aria-hidden="true"></span>' +
        '<span class="barra__toggle-linea" aria-hidden="true"></span>' +
        '<span class="barra__toggle-linea" aria-hidden="true"></span>' +
        '</button>' +
        '<div class="barra__panel" id="menu-principal">' +
        (enlaces ? `<ul class="barra__enlaces">${enlaces}</ul>` : '<span class="barra__separador" aria-hidden="true"></span>') +
        '<div class="barra__acciones">' +
        '<button class="boton-icono js-tema" type="button" aria-label="Cambiar tema" title="Cambiar tema"></button>' +
        acciones +
        '</div></div></div></nav>';

      const barra = contenedor.querySelector('.barra');
      const toggle = contenedor.querySelector('.js-menu');
      const panel = contenedor.querySelector('.barra__panel');

      const cerrarMenu = (devolverFoco = false) => {
        if (!barra || !toggle) return;
        const estabaAbierto = barra.classList.contains('barra--abierta');
        barra.classList.remove('barra--abierta');
        toggle.setAttribute('aria-expanded', 'false');
        toggle.setAttribute('aria-label', 'Abrir menú de navegación');
        if (devolverFoco && estabaAbierto) toggle.focus();
      };

      if (toggle) {
        toggle.addEventListener(
          'click',
          () => {
            const abierto = toggle.getAttribute('aria-expanded') === 'true';
            toggle.setAttribute('aria-expanded', String(!abierto));
            toggle.setAttribute('aria-label', abierto ? 'Abrir menú de navegación' : 'Cerrar menú de navegación');
            barra.classList.toggle('barra--abierta', !abierto);
          },
          { signal }
        );
      }

      if (panel) {
        panel.addEventListener(
          'click',
          (evento) => {
            if (evento.target.closest('a')) cerrarMenu();
          },
          { signal }
        );
      }

      contenedor.addEventListener(
        'click',
        (evento) => {
          if (evento.target.closest('.js-tema')) alternarTema();
          if (evento.target.closest('.js-logout')) logout();
        },
        { signal }
      );

      document.addEventListener(
        'keydown',
        (evento) => {
          if (evento.key === 'Escape') cerrarMenu(true);
        },
        { signal }
      );

      document.addEventListener(
        'click',
        (evento) => {
          if (barra && !barra.contains(evento.target)) cerrarMenu();
        },
        { signal }
      );

      actualizarBotonesTema();
    };

    api
      .get('/auth/me', { permitir401: true })
      .then((datos) => {
        sesionActual = datos?.user || null;
        preparar(sesionActual);
      })
      .catch(() => preparar(null));
  }

  /* ---------- Footer ---------- */
  function renderFooter() {
    const contenedor = document.getElementById('footer');
    if (!contenedor) return;
    const anio = new Date().getFullYear();
    contenedor.innerHTML =
      '<div class="pie__contenido">' +
      '<p class="pie__marca">Librería Magna</p>' +
      '<p class="pie__lema">Catálogo, lectura y memoria.</p>' +
      `<p class="pie__meta">© ${anio} · Node.js + PostgreSQL · Interfaz en JavaScript sin frameworks</p>` +
      '</div>';
  }

  /* ---------- APIs compartidas ---------- */
  const expuesto = {
    requireSession,
    logout,
    portadaHTML,
    normalizarLista,
    badgeDeEstado: (estado) => ui.badgeEstado(estado),
    estrellasHTML: (rating) => ui.formatearRating(rating),
    urlActualConFiltros,
    temaActual,
    alternarTema,
  };
  global.main = expuesto;
  Object.assign(global, expuesto);

  /* ---------- Arranque ---------- */
  function iniciar() {
    migrarPreferenciaAntigua();
    aplicarTema(temaActual(), false);
    escucharPreferenciaDelSistema();
    renderNavbar();
    renderFooter();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciar, { once: true });
  } else {
    iniciar();
  }
})(typeof window !== 'undefined' ? window : globalThis);
