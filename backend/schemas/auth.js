// ============================================================
// schemas/auth.js
// Esquemas de registro, login, cambio de contraseña y actualización
// de perfil.
// ============================================================
const { z } = require('zod');
const { esUrlHttp } = require('./comunes');

const email = z
  .string({
    required_error: 'El correo es obligatorio',
    invalid_type_error: 'El correo debe ser texto',
  })
  .trim()
  .toLowerCase()
  .min(1, 'El correo es obligatorio')
  .max(254, 'El correo no puede superar los 254 caracteres')
  .email('El correo no tiene un formato válido');

const nombre = z
  .string({
    required_error: 'El nombre es obligatorio',
    invalid_type_error: 'El nombre debe ser texto',
  })
  .trim()
  .min(2, 'El nombre debe tener al menos 2 caracteres')
  .max(120, 'El nombre no puede superar los 120 caracteres');

const passwordRegistro = z
  .string({
    required_error: 'La contraseña es obligatoria',
    invalid_type_error: 'La contraseña debe ser texto',
  })
  .min(1, 'La contraseña es obligatoria')
  .min(8, 'La contraseña debe tener al menos 8 caracteres')
  .max(72, 'La contraseña no puede superar los 72 caracteres')
  .regex(/[A-Za-z]/, 'La contraseña debe incluir al menos una letra')
  .regex(/[0-9]/, 'La contraseña debe incluir al menos un número');

const registro = z
  .object({
    name: nombre,
    email,
    password: passwordRegistro,
    confirmPassword: z
      .string({ invalid_type_error: 'La confirmación de contraseña debe ser texto' })
      .max(72, 'La confirmación de contraseña no puede superar los 72 caracteres')
      .optional(),
  })
  .superRefine((datos, contexto) => {
    if (datos.confirmPassword !== undefined && datos.confirmPassword !== datos.password) {
      contexto.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['confirmPassword'],
        message: 'Las contraseñas no coinciden',
      });
    }
  });

const login = z.object({
  email,
  password: z
    .string({
      required_error: 'La contraseña es obligatoria',
      invalid_type_error: 'La contraseña debe ser texto',
    })
    .min(1, 'La contraseña es obligatoria'),
});

// Cambio de contraseña: la nueva reutiliza EXACTAMENTE el mismo esquema
// que el registro (passwordRegistro), para que la política no derive.
const passwordActualizar = z
  .object({
    currentPassword: z
      .string({
        required_error: 'La contraseña actual es obligatoria',
        invalid_type_error: 'La contraseña actual debe ser texto',
      })
      .min(1, 'La contraseña actual es obligatoria'),
    newPassword: passwordRegistro,
    confirmPassword: z
      .string({ invalid_type_error: 'La confirmación de contraseña debe ser texto' })
      .max(72, 'La confirmación de contraseña no puede superar los 72 caracteres')
      .optional(),
  })
  .superRefine((datos, contexto) => {
    if (datos.confirmPassword !== undefined && datos.confirmPassword !== datos.newPassword) {
      contexto.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['confirmPassword'],
        message: 'Las contraseñas no coinciden',
      });
    }
  });

const perfilActualizar = z
  .object({
    name: nombre,
    avatar_url: z
      .string({ invalid_type_error: 'La URL del avatar debe ser texto' })
      .trim()
      .max(500, 'La URL del avatar no puede superar los 500 caracteres')
      .refine(esUrlHttp, 'La URL del avatar debe ser http(s) válida o quedar vacía'),
  })
  .partial()
  .refine((datos) => Object.keys(datos).length > 0, {
    message: 'Enviá al menos un campo para actualizar',
    path: [],
  });

module.exports = { registro, login, passwordActualizar, perfilActualizar };
