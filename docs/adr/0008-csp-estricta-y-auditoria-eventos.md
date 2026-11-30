# 0008. CSP estricta sin CDN y auditoría de eventos de seguridad

- Estado: Aceptado
- Fecha: 2026-11-29
- Decisores: mantenedor del proyecto

## Contexto y problema

El frontend se rediseñó para servirse completo desde el mismo origen: las nueve
páginas de `frontend/pages`, los estilos de `frontend/css`, los módulos de
`frontend/js` y las fuentes, fondos y portadas de `frontend/assets`. Sin embargo,
la política de seguridad de contenido (CSP) de
`backend/middleware/security.js` conserva orígenes de la versión anterior:
`cdn.jsdelivr.net`, `cdnjs.cloudflare.com`, `fonts.googleapis.com`,
`fonts.gstatic.com`, además de `https:` para imágenes. El frontend ya no carga
esos recursos, pero la cabecera continúa autorizando scripts, estilos, fuentes e
imágenes de terceros. Es una deuda registrada en
[ARCHITECTURE.md](../ARCHITECTURE.md#8-deuda-técnica-conocida-y-hoja-de-ruta) y
en [OPERACION.md](../OPERACION.md#10-limitaciones-operativas-conocidas).

La política también debe convivir con Swagger UI, servido en `/api/docs` desde
`backend/routes/docsRoutes.js`. Swagger UI inserta un script y estilos en línea
para arrancar; si se aplicara la CSP estricta a esa ruta, la documentación
interactiva dejaría de funcionar. Relajar la política de toda la aplicación para
acomodar una página interna sería peor que aislar la excepción.

Por otro lado, la aplicación no conserva un registro duradero de eventos de
seguridad. Los logs de `pino` sirven para diagnosticar una petición concreta,
pero se rotan y no responden preguntas de auditoría como «quién cambió el rol de
esta cuenta», «cuándo se eliminó este usuario» o «desde qué IP se intentó entrar
con este correo». La tabla `audit_logs` cubre ese vacío para autenticación y
mutaciones administrativas.

## Decisión

### 1. CSP estricta para la aplicación

Se eliminan de `backend/middleware/security.js` los orígenes de CDN y se adopta
esta política base:

| Directiva | Valor | Motivo |
| --- | --- | --- |
| `default-src` | `'self'` | Todo recurso no listado cae al mismo origen. |
| `script-src` | `'self'` | Solo scripts servidos por la aplicación; sin CDN ni inline. |
| `script-src-attr` | `'none'` | Sin manejadores `onclick` y similares. |
| `style-src` | `'self' 'unsafe-inline'` | El gráfico de barras fija una variable CSS (`--valor`) en el atributo `style`; no hay hojas externas. |
| `img-src` | `'self' data:` | Portadas locales, SVG y placeholders; no se permiten imágenes externas. |
| `font-src` | `'self'` | Las fuentes WOFF2 viven en `frontend/assets/fonts`. |
| `connect-src` | `'self'` | `fetch` solo a la propia API. |
| `object-src` | `'none'` | Sin plugins. |
| `base-uri`, `form-action`, `manifest-src` | `'self'` | Sin bases ni formularios externos. |
| `frame-ancestors` | `'none'` | Sin incrustación en terceros. |
| `upgrade-insecure-requests` | Solo en producción | En HTTP local rompería el desarrollo. |

`'unsafe-inline'` en `style-src` es una excepción consciente y acotada al
atributo `style` que usa el gráfico; retirarla requiere mover ese valor a clases
CSS o a atributos `data-*` con estilos estáticos. No se relajan `script-src` ni
`script-src-attr`.

Las consecuencias visibles son deliberadas: una portada con URL externa ya no se
carga y el frontend muestra el marcador local (`portada-placeholder.svg`); los
recursos que antes podían venir de un CDN dejan de estar permitidos aunque
alguien los agregue por error a una página.

El avatar del perfil sigue la misma regla: si una URL externa no carga (por
ejemplo, la foto de una cuenta de Google), `frontend/js/profile.js` escucha el
`error` de la imagen una sola vez y reemplaza el `<img>` por la inicial del
usuario, así que no queda un ícono roto. La deuda queda registrada: el esquema
`perfilActualizar` (`backend/schemas/auth.js`) sigue admitiendo cualquier URL
http(s) y el formulario no distingue por origen. Restringirlo exigiría migrar las
URLs ya guardadas y cambiar el formulario; mostrar imágenes externas requeriría
un proxy propio en `img-src` o una URL del mismo origen.

### 2. Política propia para Swagger UI

`backend/routes/docsRoutes.js` define `CSP_DOCUMENTACION` y la aplica con
`cabecerasDocumentacion` a `/api/docs` y `/api/docs.json`:

- `script-src 'self' 'unsafe-inline'` y `style-src 'self' 'unsafe-inline'`, porque
  el HTML de arranque de Swagger UI usa ambos;
- `img-src 'self' data:` y `font-src 'self' data:` para los recursos de la UI;
- `connect-src 'self'`, `object-src 'none'`, `base-uri 'self'`,
  `form-action 'self'`, `frame-ancestors 'none'` y `manifest-src 'self'`.

La cabecera se escribe en la ruta de documentación, después del `helmet`
aplicado globalmente, y solo afecta a esas respuestas. Las rutas de la API y las
páginas conservan la política estricta. `/api/docs` sigue montado antes del
límite global para que abrir la documentación no consuma cupo, y su
`requestInterceptor` sigue pidiendo el token CSRF en las operaciones mutantes.

### 3. Auditoría persistente en `audit_logs`

La migración `backend/database/migrations/002_alinear_usuarios_y_auditoria.sql`
crea la tabla (también presente en `backend/database/database.sql` para
instalaciones nuevas):

```sql
CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(64) NOT NULL,
  target_type VARCHAR(40),
  target_id INTEGER,
  metadata JSONB,
  ip_address VARCHAR(45),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```

La misma migración alinea `users.name` y `users.email` con los límites de zod
(`VARCHAR(120)` y `VARCHAR(254)`), una deuda anterior que quedaba en el mismo
cambio de esquema. No hay una clave foránea polimórfica para `target_type` y
`target_id`: la tabla documenta el recurso afectado sin impedir que el evento
sobreviva a su eliminación. `actor_user_id` usa `ON DELETE SET NULL` para
conservar el evento si se borra la cuenta que lo ejecutó.

Los índices sostienen las consultas de investigación:

- `idx_audit_logs_actor_created` sobre `(actor_user_id, created_at DESC)`;
- `idx_audit_logs_action_created` sobre `(action, created_at DESC)`;
- `idx_audit_logs_target` sobre `(target_type, target_id)`.

`backend/services/auditService.js` centraliza las escrituras:

- `ACCIONES` es un catálogo congelado con `AUTH_LOGIN`, `AUTH_LOGIN_FAILED`,
  `AUTH_REGISTER`, `USER_ROLE_CHANGED` y `USER_DELETED`;
- `registrar(evento)` inserta con parámetros `$1..$6`, nunca interpola valores;
- la IP se toma de `req.ip` (respeta `trust proxy`) y, si falta, de
  `req.socket.remoteAddress`; se recorta a 45 caracteres (IPv4/IPv6);
- *no* se guardan contraseñas, hashes ni tokens; `metadata` solo lleva contexto
  del evento (por ejemplo, `previous_role` y `role`);
- un fallo de PostgreSQL al insertar se registra como advertencia y devuelve
  `false`; no se propaga, para que la auditoría no tumbe la operación de negocio.
  Una acción inválida sí lanza `TypeError`, porque es un error de programación.

Puntos de registro:

| Flujo | Acción | Actor | Objetivo | Metadata |
| --- | --- | --- | --- | --- |
| Registro local | `AUTH_REGISTER` | cuenta creada | usuario | email |
| Login correcto | `AUTH_LOGIN` | cuenta | usuario | email, `metodo: "password"` |
| Login fallido | `AUTH_LOGIN_FAILED` | `NULL` | usuario si el correo existe | email |
| Login con Google | `AUTH_LOGIN` | cuenta | usuario | email, `metodo: "google"` |
| Cambio de rol | `USER_ROLE_CHANGED` | admin | usuario | rol anterior y nuevo |
| Baja de usuario | `USER_DELETED` | admin | usuario | `NULL` |

Las llamadas viven en `backend/controllers/authController.js` y
`backend/controllers/userController.js`, después de la operación de negocio y
antes de responder. La auditoría es **best effort**: no comparte transacción con
el alta, el cambio de rol ni la baja. Si la tabla no está disponible, el evento
se pierde y queda un aviso en el log, pero la respuesta al cliente no cambia.

No se expone todavía un endpoint de lectura de auditoría. La consulta se hace
con SQL y permisos de base; un panel o una exportación de auditoría requerirían
un ADR propio y una política de acceso.

## Consecuencias

### Positivas

- La CSP deja de confiar en CDNs y en cualquier host HTTPS de imágenes. Un XSS
  que logre inyectar una etiqueta no puede cargar su payload desde un origen
  externo permitido por la política.
- La interfaz sigue funcionando sin red externa: fuentes, estilos, scripts y
  fondos son locales. La aplicación no depende de jsDelivr, cdnjs ni Google
  Fonts para verse correctamente.
- Swagger UI conserva su funcionalidad sin abrir `unsafe-inline` a toda la
  aplicación; la excepción está limitada a `/api/docs` y `/api/docs.json`.
- La auditoría responde preguntas de incidentes después de reiniciar el proceso
  y de rotar logs: actor, acción, objetivo, IP y fecha quedan en PostgreSQL.
- El registro de un cambio de rol incluye el valor anterior y el nuevo, lo que
  permite reconstruir la transición.
- Un fallo de auditoría no interrumpe el login ni la administración; la
  disponibilidad del camino crítico no depende de una tabla accesoria.

### Negativas

- La CSP estricta rompe la visualización de portadas con URL externa. El
  frontend muestra el marcador local, pero un usuario que esperaba ver su imagen
  remota nota el cambio. Servirlas desde `frontend/assets` o un proxy propio es
  trabajo pendiente.
- `style-src` conserva `'unsafe-inline'`; no es una CSP completamente libre de
  inline. Eliminarlo requiere cambiar la forma en que el gráfico fija su valor.
- Swagger UI mantiene una política más laxa en su ruta. Aunque está aislada, un
  fallo de XSS en la documentación tendría menos barreras que en la aplicación.
- La auditoría no es transaccional. Si el proceso cae entre la operación y el
  `INSERT`, o si `audit_logs` no existe, el evento se pierde. Una consistencia
  estricta necesitaría una transacción compartida, un outbox o un trigger.
- La tabla crece sin límite y contiene datos personales (email e IP). Hace falta
  una política de retención, respaldo y acceso restringido; hoy no hay purga ni
  particionado.
- Las mutaciones hechas por SQL directo, los cambios de contraseña y los fallos
  de Google no generan eventos. La cobertura es la de los flujos instrumentados,
  no la de toda la base.
- Cada login y cada mutación administrativa suma una escritura. En un pico de
  intentos fallidos, la auditoría también escribe; el límite de login de 5
  intentos por 15 minutos acota ese efecto, pero no lo elimina.

### Neutrales

- No se agrega ninguna dependencia: la CSP y la auditoría usan Express,
  PostgreSQL y `pg` ya presentes.
- Los logs de `pino` siguen siendo la herramienta para seguir una petición por
  `requestId`; `audit_logs` es el registro de seguridad, no un reemplazo del log
  de acceso.
- `audit_logs` no tiene una FK sobre `target_id`; es una decisión deliberada para
  admitir distintos tipos de objetivo sin acoplar el esquema.
- La migración es idempotente y se aplica con `psql`, igual que las anteriores.

## Alternativas consideradas

- **Dejar la CSP como estaba.** No rompe nada, pero mantiene autorizados orígenes
  que el frontend ya no usa y convierte un compromiso de CDN en un compromiso de
  la aplicación. Se descartó.
- **Permitir `'unsafe-inline'` globalmente para Swagger UI.** Más simple, pero
  debilita todas las páginas por una herramienta interna. La política por ruta
  tiene un costo bajo y un alcance claro.
- **CSP con nonces o hashes.** Más estricta que `'unsafe-inline'`, pero exigiría
  generar HTML dinámico para páginas que hoy son estáticas y tocar el arranque de
  Swagger UI. Se puede evaluar cuando haya plantillas de servidor.
- **Auditoría solo en logs de `pino`.** Cero esquema, pero no es consultable,
  depende de la retención y se pierde al rotar; no sirve como evidencia de un
  cambio de rol.
- **Triggers de PostgreSQL.** Capturarían cambios aunque se hicieran por SQL
  directo, pero no tendrían actor, IP ni contexto de la petición, y no podrían
  registrar un login fallido. Se prefirió la capa de servicio.
- **Auditoría en la misma transacción que la operación.** Garantiza consistencia,
  pero obliga a que un fallo de la tabla accesoria tumbe el login o el cambio de
  rol. Si se necesita, el siguiente paso es un patrón outbox, no un `JOIN`
  implícito.
- **Servicio externo de auditoría o SIEM.** Adecuado para varias aplicaciones y
  retención centralizada, pero agrega infraestructura y credenciales para un
  proyecto de un solo proceso.

## Referencias

- `backend/middleware/security.js`: directivas CSP y configuración de `helmet`.
- `backend/routes/docsRoutes.js`: `CSP_DOCUMENTACION` y `cabecerasDocumentacion`.
- `backend/services/auditService.js`: catálogo de acciones y `registrar`.
- `backend/controllers/authController.js`: eventos de registro y login.
- `backend/controllers/userController.js`: cambio de rol y baja de usuario.
- `backend/database/migrations/002_alinear_usuarios_y_auditoria.sql`: tabla,
  índices y columnas de usuario.
- `backend/database/database.sql`: esquema para instalaciones nuevas.
- `backend/test/unit/auditService.test.js`,
  `backend/test/unit/authController.test.js`,
  `backend/test/unit/middleware.test.js` y
  `backend/test/integration/sessionSecurity.test.js`.
- `frontend/js/main.js` y `frontend/js/ui.js`: portada y marcador local.
- `docs/OPERACION.md`, secciones 4 y 10; `docs/ARCHITECTURE.md`, secciones 3 y 8.
