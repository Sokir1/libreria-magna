/* ============================================================
   ui.js — Componentes de interfaz sin framework
   - Avisos (toast) accesibles y autocerrables
   - Diálogo de confirmación nativo con foco atrapado
   - Estados de carga (skeleton), vacío y error
   - Formato de fechas, ratings y estados
   ============================================================ */
(function (global) {
  'use strict';

  const PLACEHOLDER_PORTADA = '/assets/img/portada-placeholder.svg';
  const TIPOS_TOAST = new Set(['exito', 'error', 'info', 'advertencia']);
  const ALIAS_TIPOS = {
    success: 'exito',
    exito: 'exito',
    error: 'error',
    danger: 'error',
    info: 'info',
    warning: 'advertencia',
    advertencia: 'advertencia',
  };
  const ETIQUETAS_ESTADO = {
    por_leer: 'Por leer',
    leyendo: 'Leyendo',
    leido: 'Leído',
    abandonado: 'Abandonado',
  };
  const MAX_TOASTS = 4;

  function escapeHTML(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, (caracter) => {
      const entidades = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      };
      return entidades[caracter];
    });
  }

  function normalizarTipo(tipo) {
    const normalizado = ALIAS_TIPOS[String(tipo || 'info').toLowerCase()] || 'info';
    return TIPOS_TOAST.has(normalizado) ? normalizado : 'info';
  }

  function urlSegura(valor) {
    if (!valor || typeof valor !== 'string') return '';
    const limpio = valor.trim();
    if (!limpio || limpio.startsWith('//')) return '';
    try {
      const url = new global.URL(limpio, global.location.origin);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
      return url.href;
    } catch {
      return '';
    }
  }

  /* ---------- Avisos ---------- */
  function obtenerRegionToasts() {
    let region = document.getElementById('toast-region');
    if (!region) {
      region = document.createElement('div');
      region.id = 'toast-region';
      region.className = 'toast-region';
      region.setAttribute('aria-live', 'polite');
      region.setAttribute('aria-atomic', 'false');
      region.setAttribute('role', 'status');
      document.body.appendChild(region);
    }
    return region;
  }

  function cerrarToast(toast) {
    if (!toast || toast.dataset.cerrando === '1') return;
    toast.dataset.cerrando = '1';
    toast.classList.add('toast--saliendo');
    const quitar = () => toast.remove();
    toast.addEventListener('animationend', quitar, { once: true });
    global.setTimeout(quitar, 240);
  }

  function programarCierre(toast, duracion) {
    let temporizador = global.setTimeout(() => cerrarToast(toast), duracion);
    const pausar = () => global.clearTimeout(temporizador);
    const reanudar = () => {
      pausar();
      temporizador = global.setTimeout(() => cerrarToast(toast), 2400);
    };
    toast.addEventListener('mouseenter', pausar);
    toast.addEventListener('focusin', pausar);
    toast.addEventListener('mouseleave', reanudar);
    toast.addEventListener('focusout', reanudar);
  }

  function toast(mensaje, tipo = 'info', opciones = {}) {
    const texto = String(mensaje ?? '').trim();
    if (!texto) return null;

    const region = obtenerRegionToasts();
    while (region.children.length >= MAX_TOASTS) {
      cerrarToast(region.firstElementChild);
      if (region.firstElementChild) region.firstElementChild.remove();
    }

    const variante = normalizarTipo(tipo);
    const aviso = document.createElement('div');
    aviso.className = `toast toast--${variante}`;
    aviso.setAttribute('role', variante === 'error' ? 'alert' : 'status');

    const icono = document.createElement('span');
    icono.className = 'toast__icono';
    icono.setAttribute('aria-hidden', 'true');
    icono.textContent = variante === 'exito' ? '✓' : variante === 'error' ? '!' : variante === 'advertencia' ? '!' : 'i';

    const cuerpo = document.createElement('p');
    cuerpo.className = 'toast__texto';
    cuerpo.textContent = texto;

    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'toast__cerrar';
    boton.setAttribute('aria-label', 'Cerrar aviso');
    boton.textContent = '×';
    boton.addEventListener('click', () => cerrarToast(aviso));

    aviso.append(icono, cuerpo, boton);
    region.appendChild(aviso);

    const duracion = opciones.duracion ?? (variante === 'error' ? 7000 : 5000);
    programarCierre(aviso, duracion);
    return aviso;
  }

  /* ---------- Diálogo de confirmación ---------- */
  let dialogo = null;
  let resolverDialogo = null;
  let focoAnterior = null;
  let dialogoAbierto = false;

  function construirDialogo() {
    const elemento = document.createElement('dialog');
    elemento.className = 'confirmacion';
    elemento.setAttribute('aria-modal', 'true');
    elemento.setAttribute('aria-labelledby', 'confirmacion-titulo');
    elemento.setAttribute('aria-describedby', 'confirmacion-mensaje');

    const contenido = document.createElement('div');
    contenido.className = 'confirmacion__contenido';

    const titulo = document.createElement('h2');
    titulo.id = 'confirmacion-titulo';
    titulo.className = 'confirmacion__titulo';

    const mensaje = document.createElement('p');
    mensaje.id = 'confirmacion-mensaje';
    mensaje.className = 'confirmacion__mensaje';

    const acciones = document.createElement('div');
    acciones.className = 'confirmacion__acciones';

    const cancelar = document.createElement('button');
    cancelar.type = 'button';
    cancelar.className = 'boton boton--fantasma';
    cancelar.dataset.accion = 'cancelar';

    const aceptar = document.createElement('button');
    aceptar.type = 'button';
    aceptar.className = 'boton boton--primario';
    aceptar.dataset.accion = 'aceptar';

    acciones.append(cancelar, aceptar);
    contenido.append(titulo, mensaje, acciones);
    elemento.appendChild(contenido);

    elemento.addEventListener('click', (evento) => {
      if (evento.target === elemento) {
        const rect = elemento.getBoundingClientRect();
        const fuera =
          evento.clientX < rect.left ||
          evento.clientX > rect.right ||
          evento.clientY < rect.top ||
          evento.clientY > rect.bottom;
        if (fuera) cerrarDialogo(false);
      }
    });

    elemento.addEventListener('cancel', (evento) => {
      evento.preventDefault();
      cerrarDialogo(false);
    });

    elemento.addEventListener('keydown', (evento) => {
      if (evento.key !== 'Tab') return;
      const enfocables = Array.from(
        elemento.querySelectorAll(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      );
      if (enfocables.length === 0) return;
      const primero = enfocables[0];
      const ultimo = enfocables[enfocables.length - 1];
      if (evento.shiftKey && document.activeElement === primero) {
        evento.preventDefault();
        ultimo.focus();
      } else if (!evento.shiftKey && document.activeElement === ultimo) {
        evento.preventDefault();
        primero.focus();
      }
    });

    elemento.addEventListener('close', () => {
      if (dialogoAbierto) resolverDialogo(false);
    });

    return elemento;
  }

  function cerrarDialogo(resultado) {
    if (!dialogo || !dialogoAbierto) return;
    dialogoAbierto = false;
    const resolver = resolverDialogo;
    resolverDialogo = null;
    dialogo.close();
    if (focoAnterior && typeof focoAnterior.focus === 'function') {
      focoAnterior.focus();
    }
    focoAnterior = null;
    if (resolver) resolver(Boolean(resultado));
  }

  function confirmar(opciones = {}) {
    if (typeof opciones === 'string') opciones = { mensaje: opciones };
    const {
      titulo = 'Confirmar acción',
      mensaje = '',
      textoOk = 'Confirmar',
      textoCancelar = 'Cancelar',
      peligro = false,
    } = opciones;

    if (dialogoAbierto) return Promise.resolve(false);

    if (!dialogo) {
      dialogo = construirDialogo();
      document.body.appendChild(dialogo);
    }

    dialogo.querySelector('#confirmacion-titulo').textContent = titulo;
    dialogo.querySelector('#confirmacion-mensaje').textContent = mensaje;

    const cancelar = dialogo.querySelector('[data-accion="cancelar"]');
    const aceptar = dialogo.querySelector('[data-accion="aceptar"]');
    cancelar.textContent = textoCancelar;
    aceptar.textContent = textoOk;
    aceptar.classList.toggle('boton--peligro', Boolean(peligro));
    aceptar.classList.toggle('boton--primario', !peligro);

    focoAnterior = document.activeElement;
    dialogoAbierto = true;

    return new Promise((resolver) => {
      resolverDialogo = resolver;
      aceptar.onclick = () => cerrarDialogo(true);
      cancelar.onclick = () => cerrarDialogo(false);

      if (typeof dialogo.showModal === 'function') {
        dialogo.showModal();
      } else {
        dialogo.setAttribute('open', '');
      }
      global.requestAnimationFrame(() => {
        if (peligro) cancelar.focus();
        else aceptar.focus();
      });
    });
  }

  /* ---------- Skeletons ---------- */
  function skeleton(tipo = 'tarjetas', cantidad = 6) {
    const total = Math.min(Math.max(Number(cantidad) || 6, 1), 12);
    if (tipo === 'tabla') {
      const filas = Array.from({ length: total }, () => (
        '<tr class="esqueleto-fila" aria-hidden="true">' +
        '<td><span class="esqueleto esqueleto--texto"></span></td>' +
        '<td><span class="esqueleto esqueleto--texto"></span></td>' +
        '<td><span class="esqueleto esqueleto--texto esqueleto--corto"></span></td>' +
        '<td><span class="esqueleto esqueleto--insignia"></span></td>' +
        '<td><span class="esqueleto esqueleto--texto"></span></td>' +
        '<td><span class="esqueleto esqueleto--boton"></span></td>' +
        '</tr>'
      )).join('');
      return filas;
    }

    if (tipo === 'lineas' || tipo === 'detalle') {
      return (
        '<div class="esqueleto-detalle" aria-hidden="true">' +
        '<div class="esqueleto esqueleto--linea esqueleto--titulo"></div>' +
        '<div class="esqueleto esqueleto--linea"></div>' +
        '<div class="esqueleto esqueleto--linea"></div>' +
        '<div class="esqueleto esqueleto--linea esqueleto--corto"></div>' +
        '</div>'
      );
    }

    const tarjetas = Array.from({ length: total }, () => (
      '<div class="esqueleto-tarjeta" aria-hidden="true">' +
      '<div class="esqueleto esqueleto--portada"></div>' +
      '<div class="esqueleto-tarjeta__cuerpo">' +
      '<div class="esqueleto esqueleto--linea esqueleto--titulo"></div>' +
      '<div class="esqueleto esqueleto--linea esqueleto--corto"></div>' +
      '<div class="esqueleto esqueleto--insignia"></div>' +
      '</div>' +
      '</div>'
    )).join('');
    return `<div class="esqueleto-rejilla">${tarjetas}</div>`;
  }

  /* ---------- Estado vacío ---------- */
  function emptyState(opciones = {}) {
    const {
      titulo = 'No hay resultados',
      mensaje = 'Todavía no hay nada para mostrar.',
      accion = null,
    } = opciones;

    let accionHTML = '';
    if (accion && accion.href && accion.texto) {
      accionHTML = `<a class="boton boton--primario" href="${escapeHTML(accion.href)}">${escapeHTML(accion.texto)}</a>`;
    } else if (accion && accion.texto) {
      accionHTML = `<button class="boton boton--primario" type="button" data-empty-action>${escapeHTML(accion.texto)}</button>`;
    }

    return (
      '<div class="estado-vacio">' +
      '<span class="estado-vacio__icono" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" focusable="false">' +
      '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>' +
      '</svg></span>' +
      `<h3 class="estado-vacio__titulo">${escapeHTML(titulo)}</h3>` +
      `<p class="estado-vacio__mensaje">${escapeHTML(mensaje)}</p>` +
      accionHTML +
      '</div>'
    );
  }

  /* ---------- Estados de botón ---------- */
  function setLoading(boton, cargando) {
    const elemento = typeof boton === 'string' ? document.getElementById(boton) : boton;
    if (!elemento) return;
    const activo = Boolean(cargando);

    if (activo) {
      elemento.dataset.cargando = '1';
      elemento.classList.add('boton--cargando');
      if (!elemento.querySelector('.boton__spinner')) {
        const spinner = document.createElement('span');
        spinner.className = 'boton__spinner';
        spinner.setAttribute('aria-hidden', 'true');
        elemento.prepend(spinner);
      }
      if ('disabled' in elemento) elemento.disabled = true;
      elemento.setAttribute('aria-busy', 'true');
    } else {
      delete elemento.dataset.cargando;
      elemento.classList.remove('boton--cargando');
      const spinner = elemento.querySelector('.boton__spinner');
      if (spinner) spinner.remove();
      if ('disabled' in elemento) elemento.disabled = false;
      elemento.removeAttribute('aria-busy');
    }
  }

  /* ---------- Formularios ---------- */
  function marcarErrorCampo(campo, mensaje, idError) {
    if (!campo) return;
    campo.setAttribute('aria-invalid', 'true');
    campo.classList.add('campo__control--error');
    const id = idError || campo.dataset.errorId;
    if (id) {
      const error = document.getElementById(id);
      if (error) {
        error.textContent = mensaje;
        error.hidden = false;
      }
    }
  }

  function limpiarErrorCampo(campo, idError) {
    if (!campo) return;
    campo.removeAttribute('aria-invalid');
    campo.classList.remove('campo__control--error');
    const id = idError || campo.dataset.errorId;
    if (id) {
      const error = document.getElementById(id);
      if (error) {
        error.textContent = '';
        error.hidden = true;
      }
    }
  }

  function enfocarPrimerError(contenedor = document) {
    const campo = contenedor.querySelector('[aria-invalid="true"]');
    if (campo && typeof campo.focus === 'function') campo.focus();
  }

  function mostrarAlerta(contenedor, mensaje) {
    const elemento = typeof contenedor === 'string' ? document.getElementById(contenedor) : contenedor;
    if (!elemento) return;
    elemento.textContent = mensaje;
    elemento.hidden = !mensaje;
  }

  function ocultarAlerta(contenedor) {
    const elemento = typeof contenedor === 'string' ? document.getElementById(contenedor) : contenedor;
    if (!elemento) return;
    elemento.textContent = '';
    elemento.hidden = true;
  }

  /* ---------- Formatos ---------- */
  function formatearFecha(fecha, opciones = {}) {
    if (!fecha) return '—';
    const valor = fecha instanceof Date ? fecha : new Date(fecha);
    if (Number.isNaN(valor.getTime())) return '—';
    try {
      return new Intl.DateTimeFormat('es-CL', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        ...opciones,
      }).format(valor);
    } catch {
      return '—';
    }
  }

  function formatearRating(valor, opciones = {}) {
    const maximo = Math.max(1, Number(opciones.max) || 5);
    const numero = Number(valor);
    const estrellas = Number.isFinite(numero) ? Math.min(maximo, Math.max(0, Math.round(numero))) : 0;
    const mostrarNumero = Boolean(opciones.mostrarNumero);

    if (estrellas === 0) {
      return (
        '<span class="estrellas estrellas--vacio" role="img" aria-label="Sin calificar">' +
        `<span class="estrellas__simbolos" aria-hidden="true">${'☆'.repeat(maximo)}</span>` +
        '</span>'
      );
    }

    const etiqueta = `${estrellas} de ${maximo} ${estrellas === 1 ? 'estrella' : 'estrellas'}`;
    const simbolos = '★'.repeat(estrellas) + '☆'.repeat(maximo - estrellas);
    return (
      `<span class="estrellas" role="img" aria-label="${etiqueta}">` +
      `<span class="estrellas__simbolos" aria-hidden="true">${simbolos}</span>` +
      (mostrarNumero ? `<span class="estrellas__numero" aria-hidden="true">${estrellas}/${maximo}</span>` : '') +
      '</span>'
    );
  }

  function badgeEstado(estado) {
    const clave = ETIQUETAS_ESTADO[estado] ? estado : 'por_leer';
    return `<span class="insignia insignia--${clave}">${escapeHTML(ETIQUETAS_ESTADO[clave])}</span>`;
  }

  function cargandoRegion(region, cargando) {
    const elemento = typeof region === 'string' ? document.getElementById(region) : region;
    if (!elemento) return;
    if (cargando) elemento.setAttribute('aria-busy', 'true');
    else elemento.removeAttribute('aria-busy');
  }

  /* ---------- Imágenes con placeholder local ---------- */
  document.addEventListener(
    'error',
    (evento) => {
      const imagen = evento.target;
      if (!(imagen instanceof HTMLImageElement) || !imagen.classList.contains('js-portada')) return;
      if (imagen.dataset.fallbackAplicado === '1') return;
      imagen.dataset.fallbackAplicado = '1';
      imagen.src = PLACEHOLDER_PORTADA;
      imagen.alt = imagen.dataset.altError || 'Portada no disponible';
      imagen.classList.add('portada--vacia');
    },
    true
  );

  const ui = {
    PLACEHOLDER_PORTADA,
    escapeHTML,
    urlSegura,
    toast,
    confirmar,
    skeleton,
    emptyState,
    setLoading,
    marcarErrorCampo,
    limpiarErrorCampo,
    enfocarPrimerError,
    mostrarAlerta,
    ocultarAlerta,
    formatearFecha,
    formatearRating,
    badgeEstado,
    cargandoRegion,
  };

  global.ui = ui;
  global.escapeHTML = escapeHTML;
})(typeof window !== 'undefined' ? window : globalThis);
