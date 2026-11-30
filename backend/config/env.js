// ============================================================
// config/env.js
// Validación central de variables de entorno con zod.
// Se ejecuta al arrancar: si falta algo crítico, falla con un
// mensaje claro en español y sin imprimir valores secretos.
// ============================================================
const path = require('path');
const dotenv = require('dotenv');
const { z } = require('zod');

// Cargamos backend/.env sin depender del directorio desde el que se ejecute.
dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

// `node --test` no define NODE_ENV. En este proyecto la suite se ejecuta sin
// variables de producción, así que tratamos al runner como entorno de pruebas
// aunque el shell herede otro NODE_ENV.
const enRunnerDePruebas = Boolean(process.env.NODE_TEST_CONTEXT);
const entornoDeclarado = (process.env.NODE_ENV || '').trim();
const nodeEnv = enRunnerDePruebas ? 'test' : entornoDeclarado || 'development';

// Alineamos process.env para librerías que miran NODE_ENV por su cuenta
// (por ejemplo, express-session al avisar por MemoryStore).
if (enRunnerDePruebas) {
  process.env.NODE_ENV = 'test';
}

// Preprocesa cadenas vacías de .env como si no estuvieran definidas.
function opcional(esquema) {
  return z.preprocess(
    (valor) => (typeof valor === 'string' && valor.trim() === '' ? undefined : valor),
    esquema
  );
}

const esquemaPuerto = z.coerce
  .number({ invalid_type_error: 'debe ser un número' })
  .int('debe ser un número entero')
  .min(1, 'debe estar entre 1 y 65535')
  .max(65535, 'debe estar entre 1 y 65535');

const nivelDeLogPorDefecto = nodeEnv === 'test' ? 'silent' : nodeEnv === 'production' ? 'info' : 'debug';

const esquemaTrustProxy = z
  .preprocess(
    (valor) => (typeof valor === 'string' && valor.trim() === '' ? undefined : valor),
    z.string().optional()
  )
  .transform((valor, ctx) => {
    if (valor === undefined) return false;

    const texto = valor.trim();
    const minusculas = texto.toLowerCase();

    if (minusculas === 'false') return false;
    if (minusculas === 'true') return true;

    if (/^\d+$/.test(texto)) {
      const saltos = Number(texto);
      if (saltos < 1 || saltos > 10) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            'debe ser false, true, un número de saltos entre 1 y 10, un preset (loopback, linklocal, uniquelocal) o una lista de IPs/CIDR separada por comas',
        });
        return z.NEVER;
      }
      return saltos;
    }

    if (['loopback', 'linklocal', 'uniquelocal'].includes(minusculas)) {
      return minusculas;
    }

    const entradas = texto
      .split(',')
      .map((entrada) => entrada.trim())
      .filter(Boolean);
    const patronIp = /^(?:(?:\d{1,3}\.){3}\d{1,3}|[0-9a-fA-F:]+)(?:\/\d{1,3})?$/;

    if (entradas.length > 0 && entradas.every((entrada) => patronIp.test(entrada))) {
      return entradas;
    }

    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        'debe ser false, true, un número de saltos entre 1 y 10, un preset (loopback, linklocal, uniquelocal) o una lista de IPs/CIDR separada por comas',
    });
    return z.NEVER;
  });

const esquemaEntorno = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test'], {
      errorMap: () => ({
        message: 'debe ser uno de: development, production, test',
      }),
    }),
    PORT: opcional(esquemaPuerto.default(3000)),
    TRUST_PROXY: esquemaTrustProxy,
    LOG_LEVEL: opcional(
      z
        .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'], {
          errorMap: () => ({
            message: 'debe ser uno de: fatal, error, warn, info, debug, trace, silent',
          }),
        })
        .default(nivelDeLogPorDefecto)
    ),
    SESSION_SECRET: z
      .string({
        required_error: 'es obligatoria',
        invalid_type_error: 'debe ser texto',
      })
      .min(32, 'debe tener al menos 32 caracteres'),
    SESSION_TTL_HORAS: opcional(
      z.coerce
        .number({ invalid_type_error: 'debe ser un número' })
        .int('debe ser un número entero')
        .min(1, 'debe ser mayor o igual a 1')
        .max(720, 'no puede superar las 720 horas')
        .default(24)
    ),
    DATABASE_URL: opcional(
      z
        .string()
        .trim()
        .url('debe ser una URL válida, por ejemplo postgres://usuario:clave@localhost:5432/libreria_pablito')
        .optional()
    ),
    DB_HOST: z.string().trim().min(1, 'no puede estar vacía').default('localhost'),
    DB_PORT: opcional(esquemaPuerto.default(5432)),
    DB_USER: z.string().trim().min(1, 'no puede estar vacía').default('postgres'),
    DB_PASSWORD: z.string().default(''),
    DB_NAME: z.string().trim().min(1, 'no puede estar vacía').default('libreria_pablito'),
    GOOGLE_CLIENT_ID: opcional(z.string().trim().min(1, 'no puede estar vacía').optional()),
    GOOGLE_CLIENT_SECRET: opcional(z.string().trim().min(1, 'no puede estar vacía').optional()),
    METRICS_TOKEN: opcional(z.string().trim().min(1, 'no puede estar vacía').optional()),
    // Directorio donde se guardan las portadas subidas. Por defecto vive
    // fuera de frontend/ y dentro de backend/data; las pruebas lo apuntan a
    // un directorio temporal para no ensuciar el repositorio.
    COVERS_DIR: opcional(z.string().trim().min(1, 'no puede estar vacía').optional()),
  })
  .superRefine((valores, ctx) => {
    const tieneId = Boolean(valores.GOOGLE_CLIENT_ID);
    const tieneSecreto = Boolean(valores.GOOGLE_CLIENT_SECRET);

    if (tieneId !== tieneSecreto) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [tieneId ? 'GOOGLE_CLIENT_SECRET' : 'GOOGLE_CLIENT_ID'],
        message: 'GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET deben configurarse juntas (ambas o ninguna)',
      });
    }
  });

// Consideramos que hay base configurada cuando el entorno la declara de forma
// explícita; los valores por defecto de desarrollo no cuentan.
const variablesDeBase = ['DATABASE_URL', 'DB_HOST', 'DB_PORT', 'DB_USER', 'DB_PASSWORD', 'DB_NAME'];
const baseDeDatosConfigurada = variablesDeBase.some(
  (variable) => (process.env[variable] || '').trim() !== ''
);

const resultado = esquemaEntorno.safeParse({
  NODE_ENV: nodeEnv,
  PORT: process.env.PORT,
  TRUST_PROXY: process.env.TRUST_PROXY,
  LOG_LEVEL: process.env.LOG_LEVEL,
  SESSION_SECRET: process.env.SESSION_SECRET,
  SESSION_TTL_HORAS: process.env.SESSION_TTL_HORAS,
  DATABASE_URL: process.env.DATABASE_URL,
  DB_HOST: process.env.DB_HOST,
  DB_PORT: process.env.DB_PORT,
  DB_USER: process.env.DB_USER,
  DB_PASSWORD: process.env.DB_PASSWORD,
  DB_NAME: process.env.DB_NAME,
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
  METRICS_TOKEN: process.env.METRICS_TOKEN,
  COVERS_DIR: process.env.COVERS_DIR,
});

function construirMensajeDeError(errorZod) {
  const detalles = errorZod.issues
    .map((issue) => {
      const variable = issue.path.length > 0 ? issue.path.join('.') : 'configuración';
      return `  - ${variable}: ${issue.message}`;
    })
    .join('\n');

  return [
    `Configuración inválida (NODE_ENV=${nodeEnv}). Corregí estas variables de entorno:`,
    detalles,
    '',
    'Definilas en backend/.env o en el entorno del proceso. Revisá backend/.env.example.',
    "Para generar SESSION_SECRET: node -e \"process.stdout.write(require('crypto').randomBytes(48).toString('base64url'))\"",
  ].join('\n');
}

if (!resultado.success) {
  const error = new Error(construirMensajeDeError(resultado.error));
  error.esErrorDeConfiguracion = true;
  throw error;
}

const valores = resultado.data;

function congelarProfundo(objeto) {
  Object.values(objeto).forEach((valor) => {
    if (valor && typeof valor === 'object' && !Object.isFrozen(valor)) {
      congelarProfundo(valor);
    }
  });
  return Object.freeze(objeto);
}

const config = congelarProfundo({
  nodeEnv,
  isProduction: nodeEnv === 'production',
  isDevelopment: nodeEnv === 'development',
  isTest: nodeEnv === 'test',
  port: valores.PORT,
  trustProxy: valores.TRUST_PROXY,
  logLevel: valores.LOG_LEVEL,
  sessionSecret: valores.SESSION_SECRET,
  sessionTtlHoras: valores.SESSION_TTL_HORAS,
  sessionTtlMs: valores.SESSION_TTL_HORAS * 60 * 60 * 1000,
  sessionCookieName: 'lm.sid',
  databaseUrl: valores.DATABASE_URL || null,
  db: {
    configured: baseDeDatosConfigurada,
    host: valores.DB_HOST,
    port: valores.DB_PORT,
    user: valores.DB_USER,
    password: valores.DB_PASSWORD,
    name: valores.DB_NAME,
  },
  google: {
    clientId: valores.GOOGLE_CLIENT_ID || null,
    clientSecret: valores.GOOGLE_CLIENT_SECRET || null,
    enabled: Boolean(valores.GOOGLE_CLIENT_ID && valores.GOOGLE_CLIENT_SECRET),
  },
  metricsToken: valores.METRICS_TOKEN || null,
  // Las portadas subidas nunca se sirven como estáticos: se leen desde este
  // directorio y solo después de comprobar la propiedad del libro.
  coversDir: valores.COVERS_DIR || path.join(__dirname, '..', 'data', 'covers'),
  csrf: {
    cookieName: 'lm.csrf',
    headerName: 'x-csrf-token',
  },
});

module.exports = { config };
