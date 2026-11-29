#!/usr/bin/env node
// ============================================================
// tools/verificar-enlaces.mjs
// Recorre los Markdown indicados (por defecto README.md y docs/) y
// comprueba que cada enlace relativo apunte a un archivo o
// directorio existente. Ignora enlaces externos, anclas y el
// contenido de bloques o tramos de código.
//
// Uso (desde la raíz del repositorio):
//   node tools/verificar-enlaces.mjs
//   node tools/verificar-enlaces.mjs README.md docs/OPERACION.md
//
// Sale con código 1 si encuentra al menos un enlace roto.
// ============================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DESTINOS_POR_DEFECTO = ['README.md', 'docs'];

function esMarkdown(ruta) {
  return ruta.toLowerCase().endsWith('.md');
}

function listarMarkdown(entrada) {
  const absoluta = path.resolve(RAIZ, entrada);
  if (!fs.existsSync(absoluta)) {
    throw new Error(`No existe la ruta de entrada: ${entrada}`);
  }

  const estadistica = fs.statSync(absoluta);
  if (estadistica.isFile()) return esMarkdown(absoluta) ? [absoluta] : [];

  return fs
    .readdirSync(absoluta, { withFileTypes: true })
    .flatMap((hijo) => listarMarkdown(path.relative(RAIZ, path.join(absoluta, hijo.name))))
    .sort();
}

function enlacesRelativos(texto) {
  const resultado = [];
  let dentroDeBloque = false;

  for (const [indice, linea] of texto.split(/\r?\n/).entries()) {
    if (/^\s*```/.test(linea)) {
      dentroDeBloque = !dentroDeBloque;
      continue;
    }
    if (dentroDeBloque) continue;

    // Quita los tramos entre backticks para no confundir ejemplos de código
    // con enlaces reales del documento.
    const sinCodigo = linea.replace(/`[^`]*`/g, '');
    const patron = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

    for (const coincidencia of sinCodigo.matchAll(patron)) {
      resultado.push({ destino: coincidencia[1], linea: indice + 1 });
    }
  }

  return resultado;
}

function esExterno(destino) {
  return (
    /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(destino) ||
    /^(?:#|mailto:|tel:|data:)/i.test(destino)
  );
}

function normalizarDestino(destino) {
  const sinAngulos = destino.replace(/^<|>$/g, '');
  const sinConsulta = sinAngulos.split(/[?#]/, 1)[0];
  try {
    return decodeURIComponent(sinConsulta);
  } catch {
    return sinConsulta;
  }
}

function principal() {
  const entradas = process.argv.length > 2 ? process.argv.slice(2) : DESTINOS_POR_DEFECTO;
  const archivos = [...new Set(entradas.flatMap(listarMarkdown))];
  const fallos = [];
  let revisados = 0;

  for (const archivo of archivos) {
    const relativo = path.relative(RAIZ, archivo);
    const contenido = fs.readFileSync(archivo, 'utf8');

    for (const { destino, linea } of enlacesRelativos(contenido)) {
      if (esExterno(destino)) continue;

      const objetivo = normalizarDestino(destino);
      if (!objetivo) continue;

      revisados += 1;
      const absoluto = path.resolve(path.dirname(archivo), objetivo);
      if (!fs.existsSync(absoluto)) {
        fallos.push(`${relativo}:${linea} → ${destino}`);
      }
    }
  }

  if (fallos.length > 0) {
    console.error(`Enlaces roto(s): ${fallos.length} de ${revisados}`);
    for (const fallo of fallos) console.error(`  ${fallo}`);
    process.exitCode = 1;
    return;
  }

  console.log(`OK: ${revisados} enlaces relativos en ${archivos.length} archivos.`);
}

principal();
