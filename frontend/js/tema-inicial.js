/* ============================================================
   tema-inicial.js — Evita el destello de tema incorrecto.
   Se carga en el <head>, antes de las hojas de estilo.
   Preferencia guardada > preferencia del sistema.
   ============================================================ */
(function () {
  'use strict';

  const CLAVE = 'tema';
  let tema = 'light';

  try {
    const guardado = localStorage.getItem(CLAVE);
    const anterior = localStorage.getItem('darkMode');
    if (guardado === 'light' || guardado === 'dark') {
      tema = guardado;
    } else if (anterior === 'false' || anterior === 'true') {
      tema = anterior === 'false' ? 'light' : 'dark';
    } else if (window.matchMedia) {
      tema = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
  } catch {
    tema = 'light';
  }

  document.documentElement.dataset.theme = tema;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', tema === 'dark' ? '#120c08' : '#f6efe3');
})();
