#!/usr/bin/env node
// ============================================================
// tools/benchmark.mjs
// Micro-benchmark HTTP sin dependencias para Librería Magna.
//
// Usa el fetch nativo de Node 22 y un grupo fijo de workers para medir
// latencia y rendimiento de un endpoint. Pensado para comprobaciones
// locales de /api/health, /api/ready y /api/metrics; no reemplaza a una
// herramienta de carga como k6 o autocannon.
//
// Uso (desde la raíz del repositorio):
//   node tools/benchmark.mjs --url http://localhost:3000 --path /api/health
//   node tools/benchmark.mjs --path /api/metrics --token "$env:METRICS_TOKEN"
//   node tools/benchmark.mjs --path /api/books --cookie "lm.sid=..." --json
//
// Sale con código 1 si alguna petición falla (error de red o estado no 2xx).
// ============================================================
import { parseArgs } from 'node:util';
import process from 'node:process';

const AYUDA = `
Librería Magna · benchmark HTTP

Uso:
  node tools/benchmark.mjs [opciones]

Opciones:
  --url <base>          URL base del servidor (default: http://127.0.0.1:3000)
  --path <ruta>         Ruta a medir (default: /api/health)
  --method <verbo>      Método HTTP (default: GET)
  --requests <n>        Peticiones medidas (default: 300)
  --concurrency <n>     Peticiones simultáneas (default: 20)
  --warmup <n>          Peticiones de calentamiento, no medidas (default: 20)
  --timeout <ms>        Límite por petición (default: 5000)
  --token <valor>       Envía Authorization: Bearer <valor> (útil para /api/metrics)
  --cookie <valor>      Envía la cabecera Cookie (sesión lm.sid)
  --header <Nombre: valor>  Cabecera adicional; se puede repetir
  --json                Imprime el resultado como JSON
  --help, -h            Muestra esta ayuda

Ejemplos:
  node tools/benchmark.mjs --requests 500 --concurrency 25
  node tools/benchmark.mjs --path /api/ready --requests 100 --concurrency 5
  node tools/benchmark.mjs --path /api/metrics --token "$env:METRICS_TOKEN"

Código de salida: 0 si todas las respuestas son 2xx; 1 si hay errores.
`.trim();

const OPCIONES = {
  url: { type: 'string', default: 'http://127.0.0.1:3000' },
  path: { type: 'string', default: '/api/health' },
  method: { type: 'string', default: 'GET' },
  requests: { type: 'string', default: '300' },
  concurrency: { type: 'string', default: '20' },
  warmup: { type: 'string', default: '20' },
  timeout: { type: 'string', default: '5000' },
  token: { type: 'string' },
  cookie: { type: 'string' },
  header: { type: 'string', multiple: true },
  json: { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
};

function enteroPositivo(nombre, valor, defecto, minimo) {
  const numero = Number(valor === undefined ? defecto : valor);

  if (!Number.isInteger(numero) || numero < minimo) {
    throw new Error(`--${nombre} debe ser un entero mayor o igual que ${minimo}.`);
  }

  return numero;
}

function construirObjetivo(valores) {
  const base = /^https?:\/\//i.test(valores.url) ? valores.url : `http://${valores.url}`;
  let objetivo;

  try {
    objetivo = new URL(valores.path, base);
  } catch {
    throw new Error(`La URL no es válida: ${valores.url} + ${valores.path}`);
  }

  if (!/^https?:$/.test(objetivo.protocol)) {
    throw new Error('El benchmark solo admite URLs http(s).');
  }

  return objetivo;
}

function construirCabeceras(valores) {
  const cabeceras = {
    'user-agent': 'libreria-magna-benchmark/1.0',
    accept: '*/*',
  };

  if (valores.token) cabeceras.authorization = `Bearer ${valores.token}`;
  if (valores.cookie) cabeceras.cookie = valores.cookie;

  for (const linea of valores.header || []) {
    const separador = linea.indexOf(':');
    if (separador <= 0) {
      throw new Error(`Cabecera inválida (se esperaba "Nombre: valor"): ${linea}`);
    }

    const nombre = linea.slice(0, separador).trim().toLowerCase();
    const valor = linea.slice(separador + 1).trim();
    if (!nombre) throw new Error(`Cabecera inválida (sin nombre): ${linea}`);
    cabeceras[nombre] = valor;
  }

  return cabeceras;
}

async function unaPeticion(objetivo, opciones) {
  const inicio = performance.now();

  try {
    const respuesta = await fetch(objetivo, {
      method: opciones.method,
      headers: opciones.headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(opciones.timeoutMs),
    });

    // Leer el cuerpo completo es parte de la medición: así también se
    // contabiliza el costo de serialización y transferencia.
    const cuerpo = await respuesta.arrayBuffer();
    const milisegundos = performance.now() - inicio;

    return {
      exito: respuesta.status >= 200 && respuesta.status < 300,
      estado: respuesta.status,
      milisegundos,
      bytes: cuerpo.byteLength,
    };
  } catch (error) {
    const milisegundos = performance.now() - inicio;
    let motivo = error && error.message ? error.message : String(error);

    if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      motivo = 'timeout';
    }

    return {
      exito: false,
      estado: 0,
      milisegundos,
      bytes: 0,
      error: motivo,
    };
  }
}

async function ejecutarLote(objetivo, opciones, total, concurrencia, acumular) {
  const resultados = [];
  let siguiente = 0;

  async function trabajador() {
    for (;;) {
      const indice = siguiente;
      siguiente += 1;
      if (indice >= total) return;

      const resultado = await unaPeticion(objetivo, opciones);
      if (acumular) resultados.push(resultado);
    }
  }

  const trabajadores = Array.from({ length: Math.min(concurrencia, total) }, () => trabajador());
  await Promise.all(trabajadores);

  return resultados;
}

function percentil(ordenados, valor) {
  if (ordenados.length === 0) return 0;

  const indice = Math.min(
    ordenados.length - 1,
    Math.max(0, Math.ceil((valor / 100) * ordenados.length) - 1)
  );

  return ordenados[indice];
}

function calcularResumen(resultados, duracionMs) {
  const ordenados = resultados.map((resultado) => resultado.milisegundos).sort((a, b) => a - b);
  const exitosas = resultados.filter((resultado) => resultado.exito).length;
  const erroresDeRed = [...new Set(resultados.filter((resultado) => resultado.estado === 0).map((r) => r.error))];
  const estados = {};

  for (const resultado of resultados) {
    if (resultado.estado === 0) continue;
    const clave = String(resultado.estado);
    estados[clave] = (estados[clave] || 0) + 1;
  }

  const total = resultados.length;
  const suma = resultados.reduce((acumulado, resultado) => acumulado + resultado.milisegundos, 0);
  const segundos = duracionMs / 1000;

  return {
    peticiones: total,
    exitosas,
    errores: total - exitosas,
    estados,
    erroresDeRed,
    latenciasMs: {
      min: ordenados.length > 0 ? ordenados[0] : 0,
      p50: percentil(ordenados, 50),
      p90: percentil(ordenados, 90),
      p95: percentil(ordenados, 95),
      p99: percentil(ordenados, 99),
      max: ordenados.length > 0 ? ordenados[ordenados.length - 1] : 0,
      promedio: total > 0 ? suma / total : 0,
    },
    bytesRecibidos: resultados.reduce((acumulado, resultado) => acumulado + resultado.bytes, 0),
    duracionMs,
    peticionesPorSegundo: segundos > 0 ? total / segundos : 0,
  };
}

function formatearNumero(valor, decimales = 2) {
  return valor.toFixed(decimales);
}

function imprimirResumen(objetivo, opciones, resumen) {
  console.log('Librería Magna · benchmark HTTP');
  console.log(`Objetivo: ${opciones.metodo} ${objetivo.href}`);
  console.log(
    `Peticiones: ${resumen.peticiones} medidas · ${opciones.warmup} de calentamiento · ` +
      `concurrencia ${opciones.concurrencia}`
  );
  console.log('');
  console.log('Latencia (ms)');
  console.log(`  min      ${formatearNumero(resumen.latenciasMs.min)}`);
  console.log(`  p50      ${formatearNumero(resumen.latenciasMs.p50)}`);
  console.log(`  p90      ${formatearNumero(resumen.latenciasMs.p90)}`);
  console.log(`  p95      ${formatearNumero(resumen.latenciasMs.p95)}`);
  console.log(`  p99      ${formatearNumero(resumen.latenciasMs.p99)}`);
  console.log(`  max      ${formatearNumero(resumen.latenciasMs.max)}`);
  console.log(`  promedio ${formatearNumero(resumen.latenciasMs.promedio)}`);
  console.log('');
  console.log('Rendimiento');
  console.log(`  duración          ${formatearNumero(resumen.duracionMs)} ms`);
  console.log(`  peticiones/segundo ${formatearNumero(resumen.peticionesPorSegundo)}`);
  console.log(`  exitosas          ${resumen.exitosas}/${resumen.peticiones}`);
  console.log(`  bytes recibidos   ${resumen.bytesRecibidos}`);

  const estados = Object.keys(resumen.estados).sort();
  if (estados.length > 0) {
    console.log(`  estados           ${estados.map((clave) => `${clave}: ${resumen.estados[clave]}`).join(' · ')}`);
  }
  if (resumen.erroresDeRed.length > 0) {
    console.log(`  errores de red    ${resumen.erroresDeRed.join(' | ')}`);
  }
}

function principal() {
  let valores;

  try {
    ({ values: valores } = parseArgs({
      options: OPCIONES,
      allowPositionals: false,
      strict: true,
    }));
  } catch (error) {
    console.error(`Argumentos inválidos: ${error.message}`);
    console.error(AYUDA);
    process.exitCode = 2;
    return;
  }

  if (valores.help) {
    console.log(AYUDA);
    return;
  }

  try {
    const objetivo = construirObjetivo(valores);
    const opciones = {
      metodo: String(valores.method || 'GET').toUpperCase(),
      headers: construirCabeceras(valores),
      timeoutMs: enteroPositivo('timeout', valores.timeout, 5000, 1),
      concurrencia: enteroPositivo('concurrency', valores.concurrency, 20, 1),
      peticiones: enteroPositivo('requests', valores.requests, 300, 1),
      warmup: enteroPositivo('warmup', valores.warmup, 20, 0),
    };

    if (!opciones.metodo) throw new Error('--method no puede estar vacío.');

    ejecutarBenchmark(objetivo, opciones, valores.json).catch((error) => {
      console.error(`El benchmark falló: ${error.message}`);
      process.exitCode = 1;
    });
  } catch (error) {
    console.error(`Error de configuración: ${error.message}`);
    process.exitCode = 1;
  }
}

async function ejecutarBenchmark(objetivo, opciones, salidaJson) {
  const parametros = {
    method: opciones.metodo,
    headers: opciones.headers,
    timeoutMs: opciones.timeoutMs,
  };

  if (opciones.warmup > 0) {
    await ejecutarLote(objetivo, parametros, opciones.warmup, opciones.concurrencia, false);
  }

  const inicio = performance.now();
  const resultados = await ejecutarLote(
    objetivo,
    parametros,
    opciones.peticiones,
    opciones.concurrencia,
    true
  );
  const duracionMs = performance.now() - inicio;
  const resumen = calcularResumen(resultados, duracionMs);

  if (salidaJson) {
    process.stdout.write(
      `${JSON.stringify(
        {
          objetivo: { metodo: opciones.metodo, url: objetivo.href },
          peticiones: resumen.peticiones,
          concurrencia: opciones.concurrencia,
          calentamiento: opciones.warmup,
          duracionMs: resumen.duracionMs,
          peticionesPorSegundo: resumen.peticionesPorSegundo,
          exitosas: resumen.exitosas,
          errores: resumen.errores,
          estados: resumen.estados,
          erroresDeRed: resumen.erroresDeRed,
          latenciasMs: resumen.latenciasMs,
          bytesRecibidos: resumen.bytesRecibidos,
        },
        null,
        2
      )}\n`
    );
  } else {
    imprimirResumen(objetivo, opciones, resumen);
  }

  if (resumen.errores > 0) process.exitCode = 1;
}

process.on('SIGINT', () => {
  console.error('\nBenchmark interrumpido.');
  process.exit(130);
});

principal();
