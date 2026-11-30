/* ============================================================
   api.js — Cliente HTTP único de Librería Magna
   - Base /api y credenciales same-origin
   - Token CSRF opcional (tolera que el endpoint aún no exista)
   - Timeout de 10 s con AbortController y un reintento de red
   - Errores normalizados con ApiError
   - Sesión expirada: limpia estado y redirige una sola vez
   ============================================================ */
(function (global) {
  'use strict';

  const BASE = '/api';
  const TIEMPO_LIMITE_MS = 10000;
  const TIEMPO_CSRF_MS = 5000;
  const METODOS_MUTANTES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
  const RUTAS_SIN_REDIRECCION = new Set(['/auth/login', '/auth/register']);

  class ApiError extends Error {
    constructor(mensaje, opciones = {}) {
      super(mensaje);
      this.name = 'ApiError';
      this.status = opciones.status || 0;
      this.detalles = opciones.detalles ?? null;
      this.requestId = opciones.requestId ?? null;
      this.causa = opciones.causa ?? null;
    }
  }

  let csrfToken = null;
  let csrfNoDisponible = false;
  let csrfEnCurso = null;
  let redirigiendo = false;

  function esNavegador() {
    return typeof global.window !== 'undefined' && typeof global.document !== 'undefined';
  }

  function mensajePorEstado(status) {
    const mensajes = {
      400: 'La solicitud no es válida.',
      401: 'Tu sesión expiró. Inicia sesión nuevamente.',
      403: 'No tienes permisos para realizar esta acción.',
      404: 'No se encontró el recurso solicitado.',
      409: 'Ya existe un registro con esos datos.',
      422: 'Revisa los datos ingresados.',
      429: 'Demasiadas solicitudes. Espera un momento.',
      500: 'Ocurrió un error en el servidor.',
      502: 'El servidor no está disponible en este momento.',
      503: 'El servicio no está disponible en este momento.',
    };
    return mensajes[status] || `La solicitud falló (código ${status}).`;
  }

  function normalizarURL(ruta) {
    if (!ruta) return BASE;
    if (ruta === BASE || ruta.startsWith(`${BASE}/`) || ruta.startsWith(`${BASE}?`)) return ruta;
    return `${BASE}${ruta.startsWith('/') ? '' : '/'}${ruta}`;
  }

  function leerRequestId(res, datos) {
    return (
      res.headers.get('x-request-id') ||
      (datos && (datos.requestId || datos.request_id)) ||
      null
    );
  }

  async function leerCuerpo(res) {
    if (res.status === 204 || res.status === 205) return null;
    const tipo = res.headers.get('content-type') || '';
    if (tipo.includes('application/json')) {
      try {
        return await res.json();
      } catch {
        return null;
      }
    }
    const texto = await res.text();
    return texto ? { error: texto } : null;
  }

  function mensajeDeRespuesta(datos, status) {
    if (datos && typeof datos === 'object') {
      if (typeof datos.error === 'string' && datos.error.trim()) return datos.error.trim();
      if (typeof datos.mensaje === 'string' && datos.mensaje.trim()) return datos.mensaje.trim();
      if (typeof datos.message === 'string' && datos.message.trim()) return datos.message.trim();
    }
    return mensajePorEstado(status);
  }

  function crearSenal(senalExterna, tiempoLimite) {
    const controlador = new global.AbortController();
    let tiempoAgotado = false;
    const temporizador = global.setTimeout(() => {
      tiempoAgotado = true;
      controlador.abort(new global.DOMException('La solicitud tardó demasiado.', 'TimeoutError'));
    }, tiempoLimite);

    let quitarEscucha = null;
    if (senalExterna) {
      if (senalExterna.aborted) {
        controlador.abort(senalExterna.reason || new global.DOMException('Solicitud cancelada.', 'AbortError'));
      } else {
        const alAbortar = () => controlador.abort(senalExterna.reason || new global.DOMException('Solicitud cancelada.', 'AbortError'));
        senalExterna.addEventListener('abort', alAbortar, { once: true });
        quitarEscucha = () => senalExterna.removeEventListener('abort', alAbortar);
      }
    }

    return {
      signal: controlador.signal,
      tiempoAgotado: () => tiempoAgotado,
      limpiar() {
        global.clearTimeout(temporizador);
        if (quitarEscucha) quitarEscucha();
      },
    };
  }

  async function obtenerCsrfToken() {
    if (csrfToken || csrfNoDisponible || !esNavegador()) return csrfToken;
    if (csrfEnCurso) return csrfEnCurso;

    csrfEnCurso = (async () => {
      const { signal, limpiar } = crearSenal(null, TIEMPO_CSRF_MS);
      try {
        const res = await global.fetch(`${BASE}/csrf-token`, {
          method: 'GET',
          credentials: 'same-origin',
          headers: { Accept: 'application/json' },
          signal,
        });
        if (res.status === 404) {
          csrfNoDisponible = true;
          return null;
        }
        if (!res.ok) {
          csrfNoDisponible = true;
          return null;
        }
        const datos = await leerCuerpo(res);
        const token =
          datos?.csrfToken ||
          datos?.token ||
          datos?.csrf_token ||
          datos?.data?.csrfToken ||
          datos?.data?.token ||
          null;
        if (!token) {
          csrfNoDisponible = true;
          return null;
        }
        csrfToken = token;
        return token;
      } catch {
        csrfNoDisponible = true;
        return null;
      } finally {
        limpiar();
        csrfEnCurso = null;
      }
    })();

    return csrfEnCurso;
  }

  function limpiarEstadoLocal() {
    try {
      global.localStorage.removeItem('lm_usuario');
    } catch {
      /* Almacenamiento no disponible: no hay estado que limpiar. */
    }
  }

  function manejarSesionExpirada(ruta, status) {
    if (!esNavegador() || redirigiendo) return;
    if (RUTAS_SIN_REDIRECCION.has(ruta)) return;

    const pagina = global.location.pathname;
    if (/\/?(login|register)\.html$/i.test(pagina)) return;

    redirigiendo = true;
    limpiarEstadoLocal();

    const destino = `${global.location.pathname}${global.location.search}${global.location.hash}`;
    const login = `login.html?redirect=${encodeURIComponent(destino)}&expirado=1`;
    try {
      global.location.replace(login);
    } catch {
      global.location.href = login;
    }
    void status;
  }

  function debeReintentarCsrf(status, datos, mutante) {
    if (!mutante || status !== 403) return false;
    const mensaje = `${datos?.error || ''} ${datos?.message || ''}`.toLowerCase();
    return mensaje.includes('csrf') || mensaje.includes('token');
  }

  /**
   * Cuerpos binarios (File, Blob, ArrayBuffer o vistas) se envían tal cual.
   * El resto de los cuerpos sigue serializándose como JSON.
   */
  function esCuerpoBinario(body) {
    if (body === null || body === undefined) return false;
    if (typeof global.Blob !== 'undefined' && body instanceof global.Blob) return true;
    if (typeof global.ArrayBuffer !== 'undefined') {
      if (body instanceof global.ArrayBuffer) return true;
      if (typeof global.ArrayBuffer.isView === 'function' && global.ArrayBuffer.isView(body)) return true;
    }
    return false;
  }

  async function solicitar(ruta, opciones = {}) {
    const {
      method = 'GET',
      body,
      headers = {},
      signal: senalExterna = null,
      reintentar = true,
      permitir401 = false,
      tiempoLimite = TIEMPO_LIMITE_MS,
      csrf = true,
      ...resto
    } = opciones;

    const metodo = String(method).toUpperCase();
    const mutante = METODOS_MUTANTES.has(metodo);
    const url = normalizarURL(ruta);
    const usarCsrf = mutante && csrf;
    let reintentoRedUsado = false;
    let reintentoCsrfUsado = false;

    while (true) {
      const { signal, tiempoAgotado, limpiar } = crearSenal(senalExterna, tiempoLimite);
      let token = usarCsrf ? await obtenerCsrfToken() : null;

      const cabeceras = {
        Accept: 'application/json',
        ...(esCuerpoBinario(body) ? {} : { 'Content-Type': 'application/json' }),
        ...headers,
      };
      if (token) cabeceras['x-csrf-token'] = token;

      try {
        const res = await global.fetch(url, {
          method: metodo,
          credentials: 'same-origin',
          headers: cabeceras,
          body:
            body === undefined || body === null
              ? undefined
              : esCuerpoBinario(body)
                ? body
                : typeof body === 'string'
                  ? body
                  : JSON.stringify(body),
          signal,
          ...resto,
        });

        limpiar();
        const datos = await leerCuerpo(res);
        const requestId = leerRequestId(res, datos);

        if (debeReintentarCsrf(res.status, datos, usarCsrf) && !reintentoCsrfUsado) {
          reintentoCsrfUsado = true;
          csrfToken = null;
          csrfNoDisponible = false;
          continue;
        }

        if (res.status === 401 && !permitir401) {
          manejarSesionExpirada(ruta, res.status);
          throw new ApiError(mensajeDeRespuesta(datos, res.status), {
            status: 401,
            detalles: datos?.detalles ?? datos?.details ?? null,
            requestId,
          });
        }

        if (!res.ok) {
          throw new ApiError(mensajeDeRespuesta(datos, res.status), {
            status: res.status,
            detalles: datos?.detalles ?? datos?.details ?? null,
            requestId,
          });
        }

        return datos;
      } catch (error) {
        limpiar();

        if (error instanceof ApiError) throw error;

        if (senalExterna?.aborted) {
          const cancelado = new global.DOMException('Solicitud cancelada.', 'AbortError');
          cancelado.name = 'AbortError';
          throw cancelado;
        }

        const esRed = error?.name === 'TypeError' || error?.name === 'AbortError' || tiempoAgotado();
        if (esRed && reintentar && !reintentoRedUsado) {
          reintentoRedUsado = true;
          continue;
        }

        if (tiempoAgotado()) {
          throw new ApiError('La solicitud tardó demasiado. Intenta nuevamente.', {
            status: 0,
            causa: error,
          });
        }

        const mensaje = esRed
          ? 'No se pudo conectar con el servidor. Revisa tu conexión e intenta nuevamente.'
          : 'Ocurrió un error inesperado al comunicarse con el servidor.';
        throw new ApiError(mensaje, { status: 0, causa: error });
      }
    }
  }

  function get(ruta, opciones = {}) {
    return solicitar(ruta, { ...opciones, method: 'GET' });
  }

  function post(ruta, cuerpo, opciones = {}) {
    return solicitar(ruta, { ...opciones, method: 'POST', body: cuerpo });
  }

  function put(ruta, cuerpo, opciones = {}) {
    return solicitar(ruta, { ...opciones, method: 'PUT', body: cuerpo });
  }

  function patch(ruta, cuerpo, opciones = {}) {
    return solicitar(ruta, { ...opciones, method: 'PATCH', body: cuerpo });
  }

  function del(ruta, opciones = {}) {
    return solicitar(ruta, { ...opciones, method: 'DELETE' });
  }

  /**
   * Sube un archivo binario (por ejemplo la portada de un libro) como
   * cuerpo crudo de un POST. Mantiene CSRF, credenciales y el manejo de
   * errores de `solicitar`; el MIME lo aporta el propio File.
   */
  function subir(ruta, archivo, opciones = {}) {
    const tipo = archivo?.type || 'application/octet-stream';
    return solicitar(ruta, {
      ...opciones,
      method: 'POST',
      body: archivo,
      headers: { 'Content-Type': tipo, ...(opciones.headers || {}) },
      tiempoLimite: opciones.tiempoLimite ?? 30000,
    });
  }

  const api = {
    ApiError,
    solicitar,
    get,
    post,
    put,
    patch,
    del,
    subir,
    obtenerCsrfToken,
    normalizarURL,
  };

  global.api = api;
  global.ApiError = ApiError;
})(typeof window !== 'undefined' ? window : globalThis);
