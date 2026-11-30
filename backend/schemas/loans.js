// ============================================================
// schemas/loans.js
// Esquemas de los préstamos de libros: alta, edición, devolución
// y listado paginado por estado o por libro.
// ============================================================
const { z } = require('zod');
const { mensajeEnum, ausenteSiVacio, pagina, limite } = require('./comunes');

// Estados públicos de un préstamo. `overdue` es un subconjunto de
// `active` (sigue sin devolverse, pero ya pasó el vencimiento): el
// listado lo usa para destacar lo que hay que reclamar.
const ESTADOS_PRESTAMO = Object.freeze(['active', 'returned', 'overdue']);

const MAX_NOMBRE_PRESTATARIO = 120;
const MAX_NOTAS = 2000;

const FECHA_SIMPLE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Fecha coercible desde el `value` de un <input type="date"> o un ISO.
 * Las fechas sin hora se validan contra el calendario antes de crear el
 * Date: `new Date('2026-02-30')` se normaliza al 2 de marzo y no
 * queremos aceptar un vencimiento que no existe.
 */
function fecha(mensaje) {
  return z.preprocess(
    (valor) => {
      if (typeof valor !== 'string') return valor;
      const limpio = valor.trim();
      const coincidencia = FECHA_SIMPLE.exec(limpio);
      if (!coincidencia) return limpio;

      const [anio, mes, dia] = coincidencia.slice(1).map(Number);
      const fechaIngresada = new Date(Date.UTC(anio, mes - 1, dia));
      const existe =
        fechaIngresada.getUTCFullYear() === anio &&
        fechaIngresada.getUTCMonth() === mes - 1 &&
        fechaIngresada.getUTCDate() === dia;

      return existe ? limpio : '';
    },
    z.coerce.date({
      errorMap: (issue, contexto) => {
        if (issue.code === 'invalid_date') return { message: mensaje };
        return { message: contexto.defaultError };
      },
    })
  );
}

const fechaPrestamo = fecha('La fecha del préstamo debe ser una fecha válida');
const fechaVencimiento = fecha('La fecha de vencimiento debe ser una fecha válida');
const fechaDevolucion = fecha('La fecha de devolución debe ser una fecha válida');

const nombrePrestatario = z
  .string({
    required_error: 'El nombre de la persona es obligatorio',
    invalid_type_error: 'El nombre de la persona debe ser texto',
  })
  .trim()
  .min(1, 'El nombre de la persona es obligatorio')
  .max(
    MAX_NOMBRE_PRESTATARIO,
    `El nombre de la persona no puede superar los ${MAX_NOMBRE_PRESTATARIO} caracteres`
  );

const notas = z
  .string({ invalid_type_error: 'Las notas deben ser texto' })
  .trim()
  .max(MAX_NOTAS, `Las notas no pueden superar los ${MAX_NOTAS} caracteres`);

const libroId = z.coerce
  .number({
    required_error: 'El libro es obligatorio',
    invalid_type_error: 'book_id debe ser numérico',
  })
  .int('book_id debe ser un número entero')
  .positive('book_id debe ser mayor que cero');

const libroIdFiltro = z.preprocess(
  ausenteSiVacio,
  z.coerce
    .number({ invalid_type_error: 'book_id debe ser numérico' })
    .int('book_id debe ser un número entero')
    .positive('book_id debe ser mayor que cero')
    .optional()
);

const prestamoCrear = z.object({
  book_id: libroId,
  loaned_to: nombrePrestatario,
  // Si no llega, PostgreSQL usa CURRENT_TIMESTAMP.
  loaned_at: z.preprocess(ausenteSiVacio, fechaPrestamo.optional()),
  due_date: fechaVencimiento,
  notes: notas.default(''),
});

const prestamoActualizar = z
  .object({
    loaned_to: nombrePrestatario.optional(),
    // Extender (o corregir) el vencimiento es el caso de uso principal.
    due_date: fechaVencimiento.optional(),
    notes: notas.optional(),
  })
  .refine((datos) => Object.keys(datos).length > 0, {
    message: 'Enviá al menos un campo para actualizar',
    path: [],
  });

// El cuerpo puede ir vacío: en ese caso la devolución se marca con la
// fecha y hora actuales. Una fecha explícita permite registrar una
// devolución ocurrida antes de cargarla en el sistema.
const prestamoDevolucion = z.object({
  returned_at: z.preprocess(ausenteSiVacio, fechaDevolucion.optional()),
});

const consultaPrestamos = z.object({
  page: pagina,
  limit: limite,
  state: z.preprocess(
    ausenteSiVacio,
    z.enum(ESTADOS_PRESTAMO, mensajeEnum('state', ESTADOS_PRESTAMO)).optional()
  ),
  // Historial de un libro concreto. La propiedad se comprueba en el
  // servicio: un libro ajeno no devuelve préstamos (200 con lista vacía
  // o 404 al crear, según corresponda).
  book_id: libroIdFiltro,
});

module.exports = {
  prestamoCrear,
  prestamoActualizar,
  prestamoDevolucion,
  consultaPrestamos,
  ESTADOS_PRESTAMO,
  MAX_NOMBRE_PRESTATARIO,
  MAX_NOTAS,
};
