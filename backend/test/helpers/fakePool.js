// ============================================================
// test/helpers/fakePool.js
// Pool falso compatible con el subconjunto de pg que usan los
// servicios. Registra cada consulta y permite encolar respuestas
// o reemplazarlas por una función, sin tocar PostgreSQL.
//
// Uso:
//   const { crearFakePool } = require('../helpers/fakePool');
//   const pool = crearFakePool();
//   pool.setNextResult([{ total: 3 }]);
//   pool.setNextResult([{ id: 1 }]);
//   await bookService.getBooks({ userId: 1 });
//   pool.llamadas[0] // => { sql, params }
// ============================================================
'use strict';

/**
 * Crea un pool falso nuevo. Cada llamada a `query` devuelve una promesa
 * con la forma que entrega `pg`: `{ rows, rowCount }`.
 */
function crearFakePool() {
  const llamadas = [];
  const cola = [];
  const clientes = [];
  let manejador = null;

  const pool = {
    /** Historial de consultas: [{ sql, params }] en orden de ejecución. */
    llamadas,

    /** Clientes entregados por connect(), para comprobar BEGIN/COMMIT. */
    clientes,

    /**
     * Reemplaza la respuesta por una función `(sql, params) => { rows, rowCount }`
     * (puede ser async). Tiene prioridad sobre los resultados encolados.
     * Pasá `null` para desactivarla.
     */
    setQueryHandler(fn) {
      if (fn !== null && typeof fn !== 'function') {
        throw new TypeError('setQueryHandler espera una función o null');
      }
      manejador = fn;
      return pool;
    },

    /**
     * Encola el próximo resultado. Los resultados se consumen en orden FIFO,
     * así una prueba puede simular varias consultas seguidas.
     */
    setNextResult(rows) {
      if (!Array.isArray(rows)) {
        throw new TypeError('setNextResult espera un arreglo de filas');
      }
      cola.push({ rows, rowCount: rows.length });
      return pool;
    },

    /** Limpia llamadas, resultados encolados y handler. */
    reset() {
      llamadas.length = 0;
      cola.length = 0;
      clientes.length = 0;
      manejador = null;
      return pool;
    },

    /** Misma firma que Pool#query(sql, params). */
    async query(sql, params = []) {
      llamadas.push({ sql, params });

      if (manejador) return manejador(sql, params);
      if (cola.length > 0) return cola.shift();
      return { rows: [], rowCount: 0 };
    },

    /**
     * Emula Pool#connect() para probar transacciones. El cliente comparte
     * el historial y los resultados encolados con el pool.
     */
    async connect() {
      const cliente = {
        liberado: false,
        query: (sql, params = []) => pool.query(sql, params),
        release() {
          cliente.liberado = true;
        },
      };
      clientes.push(cliente);
      return cliente;
    },
  };

  return pool;
}

module.exports = { crearFakePool };
