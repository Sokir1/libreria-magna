// ============================================================
// schemas/users.js
// Esquemas del panel de administración de usuarios.
// ============================================================
const { z } = require('zod');
const { ROLES, mensajeEnum, ausenteSiVacio, pagina, limite, busqueda } = require('./comunes');

const consultaUsuarios = z.object({
  page: pagina,
  limit: limite,
  q: busqueda,
  role: z.preprocess(ausenteSiVacio, z.enum(ROLES, mensajeEnum('role', ROLES)).optional()),
});

const actualizarRol = z.object({
  role: z.enum(ROLES, mensajeEnum('El rol', ROLES)),
});

module.exports = { consultaUsuarios, actualizarRol };
