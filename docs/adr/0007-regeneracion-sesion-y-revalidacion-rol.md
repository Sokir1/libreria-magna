# 0007. Regeneración de sesión y revalidación del usuario en cada petición

- Estado: Aceptado
- Fecha: 2026-11-29
- Decisores: mantenedor del proyecto

## Contexto y problema

La autenticación descansa en una sesión de servidor guardada en PostgreSQL y
referenciada por la cookie `lm.sid` (ADR [0003](0003-autenticacion-por-sesion.md)
y [0005](0005-sesiones-y-cookies.md)). Al iniciar sesión, el controlador copia
`{ id, name, email, role }` a `req.session.user`; `requireAuth` y `requireAdmin`
leen esa copia para decidir si la petición continúa.

Ese diseño deja dos problemas de seguridad registrados como deuda en
[ARCHITECTURE.md](../ARCHITECTURE.md#8-deuda-técnica-conocida-y-hoja-de-ruta):

1. **Fijación de sesión (session fixation).** `express-session` reutiliza el
   identificador de sesión existente si el controlador no lo regenera. Un
   atacante que consiga que la víctima use un `lm.sid` conocido antes del login
   conserva ese mismo identificador después de la autenticación y puede reutilizar
   la sesión. El escenario clásico es un enlace o una subpetición que fija la
   cookie; no requiere leer la cookie `httpOnly`, solo conocer el id.
2. **Rol y existencia obsoletos.** El rol se copia a la sesión en el login. Si una
   persona es degradada de `admin` a `user`, o si su cuenta se elimina, la copia
   sigue vigente hasta que cierre sesión o venza la cookie (24 horas por defecto).
   `requireAdmin` no consulta `users.role` y una sesión de una cuenta eliminada
   puede seguir pasando `requireAuth`.

Las alternativas de fondo son un token sin estado con lista de revocación, una
vida de sesión mucho más corta o una comprobación contra PostgreSQL. Para este
proyecto —una sola instancia, PostgreSQL ya obligatorio para las sesiones y una
tabla `users` indexada por clave primaria—, la comprobación por petición es
simple y elimina la ventana de exposición sin introducir otra infraestructura.

## Decisión

Se adopta **regeneración del identificador al autenticar** y **revalidación del
usuario en PostgreSQL en cada petición protegida**.

### 1. Regenerar la sesión antes de asociar el usuario

`backend/controllers/authController.js` expone un helper `regenerateSession(req)`
que:

- rechaza la operación si `req.session` no está disponible o no implementa
  `regenerate()`;
- conserva únicamente el estado no autenticado de la sesión y descarta `user`,
  `passport` y `cookie`; la cookie la reconstruye `express-session` con el nuevo
  id;
- llama a `req.session.regenerate()` y, en el callback, vuelve a copiar el estado
  conservado;
- propaga cualquier error al manejador central. Si la regeneración falla, la
  petición responde `500` y **no** se asigna `req.session.user`; nunca se continúa
  con el id anterior.

El helper se ejecuta antes de guardar el usuario en:

- `POST /api/auth/register` (después del `INSERT` y antes de responder `201`);
- `POST /api/auth/login` (solo con credenciales válidas);
- `GET /api/auth/google/callback`, que ahora delega en
  `authController.googleCallback` a través de `asyncHandler` en
  `backend/routes/authRoutes.js`.

En el callback de Google se regenera la sesión, se copia `req.user` a
`req.session.user` y se redirige a `/dashboard.html`. El estado de Passport se
descarta a propósito: la aplicación sigue leyendo una única representación,
`req.session.user`. Como el token CSRF se deriva de `SESSION_SECRET` y no del
contenido de la sesión, la regeneración no invalida el token CSRF ya emitido.

### 2. Revalidar al usuario en cada petición protegida

`backend/middleware/auth.js` incorpora `verificarUsuarioDeSesion(req)`, que
devuelve uno de tres estados:

| Estado | Condición | Efecto |
| --- | --- | --- |
| `sin-sesion` | No hay `req.session.user` o falta `id`. | `401`. |
| `eliminado` | `authService.findUserById(id)` no encuentra la cuenta. | Se destruye la sesión (sin romper la respuesta si el almacén falla) y se responde `401`. |
| `vigente` | La cuenta existe. | Se refresca `req.session.user` con `{ id, name, email, role }` leídos de PostgreSQL y se continúa. |

Con ese resultado:

- `requireAuth` deja pasar solo el estado `vigente`; en los demás responde
  `401 { "error": "Debes iniciar sesión para acceder" }`.
- `requireAdmin` exige primero `vigente` y después el rol **actual** de la fila
  (`role === 'admin'`); si la persona perdió el rol responde
  `403 { "error": "Acceso solo para administradores" }`.
- Un error de PostgreSQL durante la revalidación se propaga con `next(error)` y
  termina en `500`. La aplicación falla cerrada: no se autoriza una petición
  porque la base no responda.

La consulta usa `findUserById`, que selecciona `id, name, email, role,
avatar_url, created_at` por clave primaria y **nunca** devuelve `password`. No se
agrega caché ni TTL: una caché de rol, por corta que sea, reintroduce la ventana
que esta decisión elimina.

`GET /api/auth/me` conserva su comportamiento: responde con la copia de la
sesión sin consultar la base. Es una lectura informativa, no una guarda de
autorización; la siguiente petición protegida refresca la copia.
`PUT /api/auth/profile` sí pasa por `requireAuth`, por lo que actualiza el nombre
sobre datos vigentes.

### 3. Límites de la decisión

- La vida de la sesión y los atributos de la cookie no cambian: `lm.sid`,
  `httpOnly`, `SameSite=Lax`, `Secure` en producción y `SESSION_TTL_HORAS` (24
  horas por defecto), definidos en `backend/lib/sessionStore.js`.
- No hay expiración deslizante ni «recordarme»; la revalidación no renueva la
  cookie.
- No se almacena el hash de la contraseña en la sesión.
- No se modifica la regla de autorización por propietario de los libros: el
  router decide sesión y rol, y el servicio/controlador decide pertenencia.

## Consecuencias

### Positivas

- Un identificador fijado antes del login deja de ser válido en el momento en que
  la víctima se autentica: el atacante no puede reutilizar la sesión nueva.
- Una degradación de rol o la eliminación de una cuenta rigen de inmediato. Ya no
  hace falta esperar 24 horas, cerrar sesiones a mano ni rotar el secreto para
  corregir un permiso.
- La sesión sigue siendo revocable en el servidor y la cookie sigue siendo
  `httpOnly`; no se introduce un token que JavaScript pueda leer.
- La huella de datos en sesión es mínima y no contiene credenciales.
- El comportamiento es fácil de auditar: dos middlewares pequeños y una consulta
  por clave primaria.

### Negativas

- Cada petición protegida agrega una consulta a PostgreSQL. Es una lectura
  indexada barata, pero aumenta la carga y el uso del pool (10 conexiones por
  proceso en `backend/config/db.js`). Con mucho tráfico, el pool y `/api/ready`
  son los primeros puntos a mirar.
- Si PostgreSQL no responde, las rutas protegidas fallan con `500` en lugar de
  seguir usando la copia de la sesión. Es el comportamiento buscado para no
  autorizar datos obsoletos, pero reduce la disponibilidad percibida.
- `GET /api/auth/me` puede mostrar un rol o un nombre anteriores hasta que otra
  petición protegida refresque la sesión. No concede permisos, pero un cliente que
  use esa respuesta para pintar el panel puede ver un estado transitorio.
- En el callback de Google se descarta el estado de Passport. Cualquier flujo
  futuro que dependa de `req.session.passport` después del callback tendría que
  revisarse.
- Si `req.session.destroy()` falla al detectar una cuenta eliminada, la fila de
  `session` puede quedar hasta la poda; la petición igual responde `401` y el
  chequeo se repite en la siguiente.
- No se resuelve el enlace de cuentas de Google por email ni la falta de
  recuperación de contraseña; son deudas distintas.

### Neutrales

- `req.session.user` sigue existiendo como copia de trabajo, pero ahora es una
  caché revalidada, no una fuente de verdad para autorizar.
- El guardado de la sesión se mantiene en `connect-pg-simple`; no se cambia el
  almacén ni el esquema de la tabla `session`.
- Los clientes no cambian su contrato: siguen enviando `lm.sid` y recibiendo
  `Set-Cookie` cuando corresponde.

## Alternativas consideradas

- **Solo regenerar el id en el login, sin revalidar el rol.** Cierra la fijación
  de sesión, pero mantiene hasta 24 horas el rol obsoleto y las sesiones de
  cuentas eliminadas. Se descartó porque deja abierta la mitad del problema.
- **TTL de sesión más corto o expiración deslizante.** Reduce la ventana, pero no
  la elimina y empeora la experiencia; no corrige una degradación de rol en
  curso.
- **Columna de versión de sesión o tabla de invalidación.** Permite invalidar sin
  consultar `users`, pero exige escribir en cada cambio de rol y seguiría sin
  detectar una cuenta eliminada por SQL directo. Agrega esquema y coordinación
  para un beneficio menor.
- **Guardar solo `user.id` y consultar en cada controlador.** Reparte la misma
  consulta por todos los controladores y duplica la lógica; el middleware es el
  único punto correcto.
- **JWT con lista negra.** Elimina la consulta de sesión, pero requiere firma,
  rotación, expiración y una lista de revocación; para una aplicación de un solo
  origen y servidor, es más complejidad con menos revocabilidad inmediata.
- **Caché de rol con TTL corto.** Baja la carga, pero vuelve a permitir una
  ventana de privilegio después de una degradación; se prefiere la consistencia.

## Referencias

- `backend/controllers/authController.js`: `regenerateSession`, registro, login y
  callback de Google.
- `backend/middleware/auth.js`: `verificarUsuarioDeSesion`, `requireAuth` y
  `requireAdmin`.
- `backend/routes/authRoutes.js`: callback de Google con `asyncHandler`.
- `backend/services/authService.js`: `findUserById` y proyección pública.
- `backend/lib/sessionStore.js`: cookie `lm.sid` y TTL.
- `backend/config/db.js`: pool de PostgreSQL.
- `backend/test/unit/authController.test.js`,
  `backend/test/unit/middleware.test.js` y
  `backend/test/integration/sessionSecurity.test.js`.
- ADR [0003](0003-autenticacion-por-sesion.md) y
  [0005](0005-sesiones-y-cookies.md).
- `docs/ARCHITECTURE.md`, secciones 6 y 8; `docs/OPERACION.md`, sección 10.
