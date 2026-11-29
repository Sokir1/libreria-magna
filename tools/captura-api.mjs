#!/usr/bin/env node
// ============================================================
// tools/captura-api.mjs
// Genera la captura de Swagger UI que ilustra la sección «API» del
// README. Usa el Edge instalado (channel: 'msedge') y no descarga
// navegadores.
//
// Uso (desde la raíz del repositorio, con la app levantada):
//   node tools/captura-api.mjs
//   node tools/captura-api.mjs --base-url http://localhost:3100
//
// Opciones:
//   --base-url <url>   Instancia a capturar (def. http://localhost:3000)
//   --out <dir>        Carpeta de salida (def. docs/screenshots)
//   --channel <canal>  msedge | chrome (def. msedge)
//   --headed           Muestra el navegador durante la captura
// ============================================================
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const requireDesdeBackend = createRequire(path.join(RAIZ, 'backend', 'package.json'));
const { chromium } = requireDesdeBackend('playwright-core');

const ANCHO = 1440;
const ALTO = 900;
const ESCALA = 2;
const MAX_BYTES = 1.5 * 1024 * 1024;

function leerArgumentos(argv) {
  const opciones = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const clave = arg.slice(2);
    const siguiente = argv[i + 1];
    if (!siguiente || siguiente.startsWith('--')) {
      opciones[clave] = true;
    } else {
      opciones[clave] = siguiente;
      i += 1;
    }
  }
  return opciones;
}

async function principal() {
  const opciones = leerArgumentos(process.argv.slice(2));
  const baseUrl = String(
    opciones['base-url'] ?? process.env.CAPTURAS_BASE_URL ?? 'http://localhost:3000',
  ).replace(/\/$/, '');
  const salida = path.resolve(
    RAIZ,
    String(opciones.out ?? process.env.CAPTURAS_OUT ?? path.join('docs', 'screenshots')),
  );
  const canal = String(opciones.channel ?? process.env.CAPTURAS_CHANNEL ?? 'msedge');
  const archivo = path.join(salida, 'api-swagger.png');

  await fs.mkdir(salida, { recursive: true });
  console.log(`Instancia: ${baseUrl}`);
  console.log(`Salida:    ${path.relative(RAIZ, archivo)}`);

  const navegador = await chromium.launch({
    channel: canal,
    headless: !opciones.headed,
  });

  try {
    const contexto = await navegador.newContext({
      viewport: { width: ANCHO, height: ALTO },
      deviceScaleFactor: ESCALA,
      locale: 'es-CL',
      colorScheme: 'light',
      reducedMotion: 'reduce',
    });
    const page = await contexto.newPage();

    await page.goto(`${baseUrl}/api/docs`, { waitUntil: 'networkidle', timeout: 60000 });
    // Swagger UI pinta un bloque por operación cuando termina de interpretar la
    // especificación; hasta entonces solo se ve el contenedor vacío.
    await page.waitForSelector('.swagger-ui .opblock', { timeout: 30000 });
    await page.waitForFunction(() => document.fonts.ready.then(() => true));
    await page.addStyleTag({
      content:
        '*, *::before, *::after { animation-duration: 0s !important; transition-duration: 0s !important; }',
    });
    await page.waitForTimeout(500);

    await page.screenshot({
      path: archivo,
      animations: 'disabled',
      caret: 'hide',
    });
  } finally {
    await navegador.close();
  }

  const { size } = await fs.stat(archivo);
  const kb = Math.round(size / 1024);
  if (size > MAX_BYTES) {
    throw new Error(
      `api-swagger.png pesa ${kb} KB; el máximo aceptado es 1,5 MB. Revisá el encuadre.`,
    );
  }
  console.log(`Listo: api-swagger.png (${kb} KB, ${ANCHO}x${ALTO} @${ESCALA}x)`);
}

principal().catch((error) => {
  console.error(`\nError: ${error.message}`);
  process.exitCode = 1;
});
