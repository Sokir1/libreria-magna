/* ============================================================
   auth.js — Inicio de sesión y registro
   Validación en línea, mensajes accesibles y redirección segura.
   ============================================================ */
(function () {
  'use strict';

  const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  // Misma política que backend/schemas/auth.js (passwordRegistro).
  const RE_LETRA = /[A-Za-z]/;
  const RE_NUMERO = /[0-9]/;
  const PASSWORD_MIN = 8;
  const PASSWORD_MAX = 72;
  const PAGINAS_PERMITIDAS = new Set([
    'index.html',
    'dashboard.html',
    'items.html',
    'create-item.html',
    'edit-item.html',
    'admin.html',
    'profile.html',
  ]);

  function parametros() {
    return new URLSearchParams(window.location.search);
  }

  function destinoSeguro(valor) {
    if (!valor) return 'dashboard.html';
    try {
      const url = new URL(valor, window.location.origin);
      if (url.origin !== window.location.origin) return 'dashboard.html';
      const archivo = url.pathname.split('/').pop() || 'index.html';
      if (!url.pathname.startsWith('/') || url.pathname.startsWith('//')) return 'dashboard.html';
      if (!PAGINAS_PERMITIDAS.has(archivo)) return 'dashboard.html';
      return `${url.pathname}${url.search}${url.hash}`;
    } catch {
      return 'dashboard.html';
    }
  }

  function mostrarMensaje(id, mensaje, tipo = 'error') {
    const contenedor = document.getElementById(id);
    if (!contenedor) return;
    contenedor.classList.remove('alerta--error', 'alerta--advertencia', 'alerta--info');
    contenedor.classList.add(`alerta--${tipo}`);
    contenedor.textContent = mensaje;
    contenedor.hidden = false;
  }

  function limpiarMensaje(id) {
    const contenedor = document.getElementById(id);
    if (!contenedor) return;
    contenedor.textContent = '';
    contenedor.hidden = true;
  }

  function conectarLimpieza(campo, idError) {
    if (!campo) return;
    campo.addEventListener('input', () => {
      ui.limpiarErrorCampo(campo, idError);
      limpiarMensaje(campo.closest('form')?.id === 'register-form' ? 'register-error' : 'login-error');
    });
    campo.addEventListener('blur', () => validarCampo(campo, idError));
  }

  // Devuelve el mensaje del primer requisito incumplido, o '' si es válida.
  function mensajePasswordRegistro(valor) {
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

  function validarCampo(campo, idError) {
    if (!campo) return true;
    const valor = campo.value.trim();
    if (campo.id === 'name') {
      if (valor.length < 2) {
        ui.marcarErrorCampo(campo, 'Ingresa tu nombre (mínimo 2 caracteres).', idError);
        return false;
      }
    } else if (campo.id === 'email') {
      if (!valor) {
        ui.marcarErrorCampo(campo, 'Ingresa tu correo electrónico.', idError);
        return false;
      }
      if (!RE_EMAIL.test(valor)) {
        ui.marcarErrorCampo(campo, 'El correo no tiene un formato válido.', idError);
        return false;
      }
    } else if (campo.id === 'password') {
      // El registro aplica la política del backend; el login conserva su
      // comprobación histórica para no bloquear cuentas anteriores.
      if (campo.form?.id === 'register-form') {
        const mensaje = mensajePasswordRegistro(campo.value);
        if (mensaje) {
          ui.marcarErrorCampo(campo, mensaje, idError);
          return false;
        }
      } else if (campo.value.length < 6) {
        ui.marcarErrorCampo(campo, 'La contraseña debe tener al menos 6 caracteres.', idError);
        return false;
      }
    } else if (campo.id === 'confirmPassword') {
      const original = document.getElementById('password');
      if (!campo.value || campo.value !== original?.value) {
        ui.marcarErrorCampo(campo, 'Las contraseñas no coinciden.', idError);
        return false;
      }
    }
    ui.limpiarErrorCampo(campo, idError);
    return true;
  }

  /* ---------- Google ---------- */
  function iniciarGoogle() {
    const boton = document.getElementById('btn-google');
    if (!boton) return;

    boton.addEventListener('click', async (evento) => {
      evento.preventDefault();
      if (boton.dataset.verificando === '1') return;
      boton.dataset.verificando = '1';
      boton.setAttribute('aria-busy', 'true');
      try {
        const datos = await api.get('/auth/google/status', { permitir401: true });
        if (datos && datos.configured) {
          window.location.assign('/api/auth/google');
          return;
        }
        mostrarMensaje(
          'google-error',
          'El inicio de sesión con Google no está configurado. Usa tu correo y contraseña.',
          'info'
        );
      } catch {
        mostrarMensaje(
          'google-error',
          'No se pudo comprobar el servicio de Google. Intenta con tu correo y contraseña.',
          'advertencia'
        );
      } finally {
        delete boton.dataset.verificando;
        boton.removeAttribute('aria-busy');
      }
    });
  }

  /* ---------- Login ---------- */
  function iniciarLogin() {
    const formulario = document.getElementById('login-form');
    if (!formulario) return;

    const email = document.getElementById('email');
    const password = document.getElementById('password');
    const boton = document.getElementById('btn-login');

    conectarLimpieza(email, 'email-error');
    conectarLimpieza(password, 'password-error');

    formulario.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      limpiarMensaje('login-error');

      const emailValido = validarCampo(email, 'email-error');
      const passwordValido = validarCampo(password, 'password-error');
      if (!emailValido || !passwordValido) {
        ui.enfocarPrimerError(formulario);
        return;
      }

      ui.setLoading(boton, true);
      try {
        const datos = await api.post(
          '/auth/login',
          { email: email.value.trim(), password: password.value },
          { permitir401: true }
        );
        ui.toast(datos?.message || 'Sesión iniciada. Te damos la bienvenida.', 'exito');
        const destino = destinoSeguro(parametros().get('redirect'));
        window.setTimeout(() => window.location.assign(destino), 450);
      } catch (error) {
        const mensaje = error?.status === 401
          ? 'Correo o contraseña incorrectos. Verifica tus datos.'
          : error?.message || 'No se pudo iniciar sesión. Intenta nuevamente.';
        mostrarMensaje('login-error', mensaje, 'error');
        if (error?.status === 401) {
          ui.marcarErrorCampo(password, 'Revisa tu contraseña.', 'password-error');
          password.focus();
        }
        ui.setLoading(boton, false);
      }
    });
  }

  /* ---------- Registro ---------- */
  function iniciarRegistro() {
    const formulario = document.getElementById('register-form');
    if (!formulario) return;

    const nombre = document.getElementById('name');
    const email = document.getElementById('email');
    const password = document.getElementById('password');
    const confirmPassword = document.getElementById('confirmPassword');
    const boton = document.getElementById('btn-register');

    conectarLimpieza(nombre, 'name-error');
    conectarLimpieza(email, 'email-error');
    conectarLimpieza(password, 'password-error');
    conectarLimpieza(confirmPassword, 'confirmPassword-error');

    formulario.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      limpiarMensaje('register-error');

      const valido =
        validarCampo(nombre, 'name-error') &&
        validarCampo(email, 'email-error') &&
        validarCampo(password, 'password-error') &&
        validarCampo(confirmPassword, 'confirmPassword-error');

      if (!valido) {
        ui.enfocarPrimerError(formulario);
        return;
      }

      ui.setLoading(boton, true);
      try {
        const datos = await api.post(
          '/auth/register',
          {
            name: nombre.value.trim(),
            email: email.value.trim(),
            password: password.value,
            confirmPassword: confirmPassword.value,
          },
          { permitir401: true }
        );
        ui.toast(datos?.message || 'Cuenta creada. Bienvenido a Librería Magna.', 'exito');
        const destino = destinoSeguro(parametros().get('redirect')) || 'dashboard.html';
        window.setTimeout(() => window.location.assign(destino), 500);
      } catch (error) {
        if (error?.status === 409) {
          ui.marcarErrorCampo(email, 'Ese correo ya está registrado.', 'email-error');
          email.focus();
        }
        mostrarMensaje('register-error', error?.message || 'No se pudo crear la cuenta.', 'error');
        ui.setLoading(boton, false);
      }
    });
  }

  function iniciar() {
    const params = parametros();
    if (params.get('error') === 'google') {
      mostrarMensaje(
        'google-error',
        'No pudimos iniciar sesión con Google. Si ya tenés una cuenta con ese correo, entrá con tu contraseña.',
        'advertencia'
      );
    }
    if (params.get('expirado') === '1') {
      ui.toast('Tu sesión expiró. Inicia sesión para continuar.', 'info');
    }

    iniciarGoogle();
    iniciarLogin();
    iniciarRegistro();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciar, { once: true });
  } else {
    iniciar();
  }
})();
