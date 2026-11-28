# Changelog

Todos los cambios notables de este proyecto se documentan en este archivo.

El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el versionado adhiere a [Semantic Versioning](https://semver.org/lang/es/).

## [Unreleased]

## [1.0.0] - 2026-11-28

### Añadido

- Catálogo personal de libros con autores, géneros, estados de lectura, notas y valoración.
- Seguimiento del progreso de lectura con los estados por leer, leyendo, leído y abandonado.
- Registro e inicio de sesión con contraseñas protegidas mediante bcrypt y sesiones de Express.
- Acceso opcional con Google OAuth 2.0, sin impedir el funcionamiento del login tradicional.
- Perfil de usuario con información de la cuenta y estadísticas de lectura.
- Panel de administración para gestionar usuarios y roles.
- API REST organizada en rutas, controladores y servicios, con endpoint de salud.
- Frontend estático de nueve páginas con estilos propios y tema oscuro.
- Esquema PostgreSQL y script de datos demo con administrador configurable por variables de entorno.
- Pruebas HTTP con `node:test` para salud, archivos estáticos, autenticación requerida, validación de registro y CORS.
- Documentación de instalación, arquitectura, estructura y alcance del proyecto.

### Seguridad

- Contraseñas almacenadas con bcrypt y sal única por cuenta.
- `SESSION_SECRET` obligatorio de al menos 32 caracteres al iniciar la aplicación.
- Cookies de sesión con `httpOnly`, `SameSite=Lax` y `Secure` en producción.
- Cabecera `X-Powered-By` deshabilitada y CORS no habilitado: la API y el frontend comparten origen.
- Consultas a PostgreSQL con parámetros enlazados.

[Unreleased]: https://github.com/Sokir1/libreria-magna/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/Sokir1/libreria-magna/releases/tag/v1.0.0
