# 0005. Configuración de sesiones y cookies; `MemoryStore` como deuda

> **Nota de vigencia (2026-11-28):** este ADR registra el estado previo al
> endurecimiento. La deuda de `MemoryStore` se resolvió: las sesiones se guardan
> en PostgreSQL con `connect-pg-simple`, la cookie se llama `lm.sid` y el login
> usa `req.session.user`. Los riesgos que siguen abiertos están en
> [ARCHITECTURE.md](../ARCHITECTURE.md#8-deuda-técnica-conocida-y-hoja-de-ruta).

- Estado: Aceptado con deuda
- Fecha: 2026-11-28
- Decisores: mantenedor del proyecto

## Contexto y problema

La autenticación descansa en una cookie de sesión (ADR 0003). La configuración de esa cookie y del almacén de sesiones determina propiedades de seguridad concretas: si JavaScript puede robarla, si viaja en peticiones cruzadas, si se pierde al reiniciar, si funciona detrás de HTTPS y si escala a más de un proceso.

En desarrollo local el proyecto corre sobre HTTP, sin proxy inverso ni TLS. En producción la aplicación debería ejecutarse detrás de un proxy que termine TLS. `express-session` trae un `MemoryStore` por defecto que sirve para desarrollo, pero advierte que no está diseñado para producción: pierde sesiones al reiniciar, no se comparte entre instancias y puede consumir memoria sin límite.

Además, el login no regenera el identificador de sesión. Un atacante que consiga fijar una cookie antes del login podría compartir la sesión autenticada si no se rota el id (session fixation). El proyecto tampoco incluye CSRF explícito, aunque `sameSite: 'lax'` limita el envío de la cookie en peticiones cruzadas.

## Decisión

Se configura `express-session` con estos valores en `backend/app.js`:

| Opción | Valor | Motivo |
| --- | --- | --- |
| `secret` | `SESSION_SECRET`, mínimo 32 caracteres | Firmar la cookie; la aplicación no arranca sin un secreto válido. |
| `resave` | `false` | No reescribir la sesión si no cambió. |
| `saveUninitialized` | `false` | No crear sesiones vacías para visitantes. |
| `cookie.maxAge` | 24 horas | Ventana de uso razonable para una aplicación personal. |
| `cookie.httpOnly` | `true` | Impedir lectura desde JavaScript. |
| `cookie.sameSite` | `'lax'` | Enviar la cookie en navegaciones de nivel superior y bloquear la mayoría de POST cruzados. |
| `cookie.secure` | `NODE_ENV === 'production'` | Exigir HTTPS en producción, permitir HTTP en local. |

Se acepta **`MemoryStore` solo para desarrollo y demostración local**. Es una deuda consciente, no una recomendación de despliegue. El paquete `connect-pg-simple` ya está instalado para reemplazarlo, pero el cambio no forma parte de este alcance.

El logout destruye la sesión y borra `connect.sid`. No se usa `cookie-session` ni un almacén externo todavía.

## Consecuencias

### Positivas

- `httpOnly` evita que un XSS lea la cookie de sesión directamente.
- `sameSite: 'lax'` bloquea el envío de la cookie en la mayoría de peticiones cross-site, incluidos formularios POST de terceros.
- `saveUninitialized: false` evita acumular sesiones de visitantes que solo miran la página de inicio.
- La cookie no se marca `secure` en desarrollo, así que el flujo local por HTTP funciona sin configuración adicional.
- La validación del secreto al arrancar evita desplegar con el valor de ejemplo.

### Negativas

- **`MemoryStore`**: las sesiones se pierden en cada reinicio, no se comparten entre procesos y el aviso de `express-session` aparece en la salida. No es apto para producción.
- **Sin rotación de id**: `login` y `register` no llaman a `req.session.regenerate()`; el id anónimo se conserva al autenticarse.
- **Sin CSRF explícito**: no hay token ni verificación de `Origin`; la protección es solo la política `sameSite`.
- **Sin `trust proxy`**: en producción, si hay un proxy inverso, `secure: true` puede impedir que la cookie se establezca si Express no confía en `X-Forwarded-Proto`.
- **Rol obsoleto**: `role` se copia a la sesión; un cambio de rol no invalida sesiones activas.
- **Sin límite de sesiones ni expiración deslizante**: la sesión dura 24 horas desde su creación y no se renueva con la actividad.
- **Enlaces de Google**: la cuenta de Google se vincula por email sin verificación adicional; el usuario creado por Google guarda un centinela en `password`.

### Neutrales

- El nombre de la cookie (`connect.sid`) es el predeterminado de `express-session`; no se personaliza.
- El almacén forma parte de la misma cookie de sesión que usa Passport, así que ambos mecanismos comparten ciclo de vida.

## Condiciones para un despliegue real

Antes de exponer la aplicación fuera de localhost:

1. Cambiar `MemoryStore` por `connect-pg-simple` (ya instalado) o Redis.
2. Llamar a `req.session.regenerate()` en login, registro y callback de Google, y volver a asignar `req.session.user` después.
3. Añadir protección CSRF (por ejemplo `csrf-csrf`, ya instalado) y verificar `Origin` en métodos de escritura.
4. Configurar `app.set('trust proxy', 1)` si hay proxy TLS y confirmar `secure: true`.
5. Montar `helmet` y limitar intentos de login con `express-rate-limit`, ambos ya en `package.json`.
6. Definir una política de invalidación: al cambiar un rol o eliminar un usuario, cerrar sus sesiones o aceptar la ventana de 24 horas.

## Alternativas consideradas

- **`connect-pg-simple`**: reutiliza PostgreSQL y reduce infraestructura; es la primera opción para reemplazar `MemoryStore`, aunque agrega una tabla de sesiones y escrituras en cada petición.
- **Redis**: mejor rendimiento y TTL nativo, pero suma un servicio que hoy no existe.
- **`cookie-session`**: elimina el store, pero el estado viaja en la cookie, no se puede invalidar del lado del servidor sin rotar el secreto y crece con cada dato.
- **JWT**: sin estado y escalable, pero la revocación requiere lista negra o expiraciones cortas; ver ADR 0003.
- **CSRF con patrón double-submit**: compatible con sesión, pero requiere una cookie y una cabecera adicionales y cambios en el frontend.

## Referencias

- `backend/app.js`: configuración de sesión.
- `backend/controllers/authController.js`: creación, destrucción y datos de sesión.
- `backend/middleware/auth.js`: lectura de `req.session.user`.
- ADR [0003](0003-autenticacion-por-sesion.md).
- `docs/ARCHITECTURE.md`, secciones 6 y 8.
