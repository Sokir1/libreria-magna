# Glosario del dominio

Términos que aparecen en el código, la interfaz y esta documentación. Las definiciones describen el comportamiento actual, no una intención futura.

| Término | Definición | Dónde vive |
| --- | --- | --- |
| **Libro** | Registro de una obra en el catálogo de una persona. Tiene título, autor, género, estado, valoración, notas y portada. En la base es una fila de `books`; en la API es el objeto `book`. | `backend/database/database.sql`, `backend/services/bookService.js` |
| **Catálogo** | Conjunto de libros que pertenece a un usuario. Un lector ve el suyo; un administrador puede paginar el de todos con `GET /api/books?scope=all`. | `backend/controllers/bookController.js` |
| **Estado de lectura** | Situación de un libro dentro del proceso de lectura. Se guarda en `books.status` y solo admite cuatro valores. | `backend/database/database.sql` |
| **Por leer** (`por_leer`) | Estado inicial por defecto: el libro está en el catálogo pero la lectura no comenzó. | `books.status` |
| **Leyendo** (`leyendo`) | La lectura está en curso. | `books.status` |
| **Leído** (`leido`) | La lectura terminó. Cuenta en `stats.byStatus.leido` y alimenta `recentCompleted`. | `books.status`, `bookService.getStats` |
| **Terminado** | Libro con `finished_at` no nulo. Es la marca que usan las estadísticas temporales (`stats.temporal`) y la meta anual, aunque `status` siga en otro valor: el estado se edita a mano. | `books.finished_at`, `bookService.getStats` |
| **Abandonado** (`abandonado`) | La lectura se interrumpió de forma deliberada. Cuenta en `stats.byStatus.abandonado`. | `books.status`, `bookService.getStats` |
| **Valoración** (`rating`) | Puntaje entero de 0 a 5. `0` y `NULL` significan «sin calificar» para la interfaz; la creación usa `0` cuando no se envía. La columna permite `NULL` y valida el rango con un `CHECK`. | `books.rating`, `bookService` |
| **Género** (`genre`) | Categoría del catálogo cerrado que define la interfaz (por ejemplo «Ficción» o «Tecnología»); por defecto vale `General`. | `books.genre`, `backend/schemas/books.js` |
| **Nota** (`notes`) | Texto libre asociado a un libro: comentarios, citas o recordatorios. Columna `TEXT`, sin límite práctico en la aplicación. | `books.notes` |
| **Portada** (`cover_url`, `cover_path`) | Imagen de cubierta. `cover_url` es la URL de presentación (http(s) heredada o el endpoint local `/api/books/{id}/cover`); `cover_path` es la ruta interna del archivo subido, fuera de `frontend/`. El frontend muestra un marcador si no hay portada o falla la carga. | `books.cover_url`, `books.cover_path`, `backend/services/coverService.js`, `frontend/js/main.js` |
| **Lector** | Persona con cuenta que gestiona su propio catálogo. En la base su rol es `user` por defecto; también puede ser `visitante` (ver abajo) sin perder acceso a sus libros. | `users.role`, `backend/middleware/auth.js` |
| **Administrador** | Usuario con rol `admin`. Puede listar todos los libros, leer, editar o eliminar el de cualquier persona y gestionar usuarios y roles. | `users.role`, `backend/routes/userRoutes.js` |
| **Visitante** | Rol `visitante` disponible en la base y en la API de administración. No es un acceso anónimo: un usuario con este rol inicia sesión y usa las rutas de libros como cualquier lector; la única diferencia práctica es que no es `admin`. | `users.role`, `backend/controllers/userController.js` |
| **Sesión** | Estado del servidor que recuerda quién inició sesión. Se identifica con la cookie `lm.sid` y guarda `{ id, name, email, role }` en `req.session.user`; dura 24 horas por defecto, se persiste en PostgreSQL, se regenera al autenticarse y se refresca desde la base en cada petición protegida. | `backend/lib/sessionStore.js`, `backend/middleware/auth.js`, `backend/controllers/authController.js` |

Términos técnicos que no son del dominio pero se usan en la documentación: **ADR** (registro de decisión de arquitectura, en [`docs/adr/`](adr/)), **endpoint** (par método + ruta de la API) y **seed** (script idempotente que crea el administrador configurado y, con `SEED_DEMO_USERS=true`, dos lectores demo y 30 libros). La **propiedad** de un libro (`books.user_id`) se explica en [ARCHITECTURE.md](ARCHITECTURE.md), sección 6.4.
