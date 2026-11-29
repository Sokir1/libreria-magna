# 0003. Autenticación por sesión en cookie, con Passport solo para Google

> **Nota de vigencia (2026-11-28):** la decisión de autenticar con sesión en
> cookie y usar Passport solo para Google sigue vigente. El nombre actual de la
> cookie es `lm.sid` y las sesiones se persisten en PostgreSQL; el detalle está
> en [ARCHITECTURE.md](../ARCHITECTURE.md#6-autenticación-sesión-y-csrf).

- Estado: Aceptado
- Fecha: 2026-11-28
- Decisores: mantenedor del proyecto

## Contexto y problema

La aplicación se consume desde un navegador, en el mismo origen que la API. Hay dos formas de entrar:

1. Registro e inicio de sesión con email y contraseña, con contraseñas hasheadas con bcrypt.
2. Google OAuth 2.0 opcional, que se habilita solo si existen `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`.

El sistema tiene roles `user`, `admin` y `visitante`, y rutas que deben distinguir entre visitante, usuario autenticado y administrador. El frontend necesita saber quién es la persona para renderizar la barra de navegación y el panel de administración, y los controladores necesitan el `id` para filtrar libros por propietario.

Las opciones principales son una sesión de servidor con cookie o un token JWT enviado en una cabecera. Una API pública para terceros o una aplicación móvil inclinarían la balanza hacia JWT; aquí no existen esos consumidores y el cliente es el mismo servidor que sirve las páginas.

## Decisión

Se adopta **autenticación por sesión de servidor con cookie**:

- `express-session` firma la cookie `connect.sid` con `SESSION_SECRET`; la cookie es `httpOnly`, `sameSite: 'lax'`, dura 24 horas y usa `secure` en producción.
- El login local se implementa a mano en `authController` con `bcrypt.compare`; **no se usa la estrategia local de Passport**.
- Tras un login o registro exitoso, el controlador guarda `req.session.user = { id, name, email, role }`.
- `requireAuth` comprueba `req.session.user`; `requireAdmin` comprueba además `role === 'admin'`.
- Passport se monta con `passport.initialize()` y `passport.session()` únicamente para el flujo de Google. La estrategia de Google se registra solo con credenciales presentes; `serializeUser` guarda el `id` y `deserializeUser` recarga el usuario.
- El callback de Google copia `req.user` a `req.session.user` antes de redirigir a `/dashboard.html`, de modo que el resto de la aplicación sigue leyendo una sola fuente: la sesión personalizada.
- El logout destruye la sesión y borra la cookie; no hay tokens que revocar ni listas de revocación.

La decisión prioriza **revocabilidad inmediata del lado del servidor** y **no exponer credenciales a JavaScript**, sobre la escalabilidad horizontal sin estado.

## Consecuencias

### Positivas

- La cookie `httpOnly` no es legible desde JavaScript, lo que reduce el impacto de un XSS en la exfiltración directa del identificador de sesión.
- Cerrar sesión invalida el estado en el servidor; no hay que esperar a que expire un token.
- El frontend no gestiona tokens ni cabeceras `Authorization`: `fetch` envía la cookie automáticamente con `credentials: 'include'`.
- El flujo local funciona sin configurar Google; Passport queda aislado a un caso opcional.
- La autorización se concentra en dos middlewares pequeños y fáciles de auditar.

### Negativas

- El estado de sesión vive en el servidor; con `MemoryStore` no hay escalado horizontal ni persistencia entre reinicios (ver ADR 0005).
- Las rutas de escritura no tienen CSRF explícito; `sameSite: 'lax'` mitiga pero no sustituye una defensa dedicada.
- El rol y el nombre se copian a la sesión al autenticar, por lo que un cambio de rol no se refleja hasta el siguiente login.
- Conviven dos representaciones del usuario en sesión (`req.session.user` y `req.session.passport`/`req.user`), lo que puede confundir a quien lea el código.
- El login local no usa Passport, así que no hay una única abstracción de autenticación; la estrategia de Google y el login local viven en archivos distintos.
- No hay refresh tokens, expiración deslizante ni «recordarme»; a las 24 horas hay que volver a entrar.

### Neutrales

- Una API para terceros o una SPA en otro dominio requeriría revisar esta decisión, probablemente con tokens y CORS explícito.

## Alternativas consideradas

- **JWT en `Authorization` o cookie**: elimina estado en el servidor y facilita escalar, pero no permite revocar un token ya emitido sin una lista negra, exige manejar expiración y almacenamiento en el cliente, y agrega complejidad criptográfica que este proyecto no necesita.
- **Passport local con `passport-local`**: unificaría el login con el flujo de Google, pero agrega una dependencia y un `serializeUser` también para el login local; el login actual son dos consultas y un `bcrypt.compare`.
- **Solo Google OAuth**: reduce el manejo de contraseñas, pero rompe el requisito de registro local y obliga a tener credenciales de Google para desarrollar.
- **Magic links por email**: buena experiencia sin contraseñas, pero requiere servicio de correo, tokens de un solo uso y más infraestructura.
- **Sesión firmada stateless (`cookie-session`)**: evita el store, pero el contenido de la cookie crece y un cambio de rol no se puede invalidar sin rotar el secreto.

## Referencias

- `backend/app.js`: configuración de sesión y Passport.
- `backend/controllers/authController.js`: registro, login, logout y `me`.
- `backend/config/passport.js`: estrategia de Google y serialización.
- `backend/middleware/auth.js`: `requireAuth` y `requireAdmin`.
- `docs/ARCHITECTURE.md`, sección 6.
