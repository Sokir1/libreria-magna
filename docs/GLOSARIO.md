# Glosario del dominio

Términos que aparecen en el código, la interfaz y esta documentación. Las definiciones describen el comportamiento actual, no una intención futura.

| Término | Definición | Dónde vive |
| --- | --- | --- |
| **Libro** | Registro de una obra en el catálogo de una persona. Tiene título, autor, género, estado, valoración, notas y portada. En la base es una fila de `books`; en la API es el objeto `book`. | `backend/database/database.sql`, `backend/services/bookService.js` |
| **Catálogo** | Conjunto de libros que pertenece a un usuario. Un lector ve el suyo; un administrador puede ver el de todos con `GET /api/books?all=true`. | `backend/controllers/bookController.js` |
| **Estado de lectura** | Situación de un libro dentro del proceso de lectura. Se guarda en `books.status` y solo admite cuatro valores. | `backend/database/database.sql` |
| **Por leer** (`por_leer`) | Estado inicial por defecto: el libro está en el catálogo pero la lectura no comenzó. | `books.status` |
| **Leyendo** (`leyendo`) | La lectura está en curso. | `books.status` |
| **Leído** (`leido`) | La lectura terminó. Es el único estado que cuenta en `stats.leidos`. | `books.status`, `bookService.getStats` |
| **Abandonado** (`abandonado`) | La lectura se interrumpió de forma deliberada. No tiene contador propio en las estadísticas; suma al total y se deduce en el dashboard. | `books.status`, `frontend/js/books.js` |
| **Valoración** (`rating`) | Puntaje entero de 0 a 5. `0` y `NULL` significan «sin calificar» para la interfaz; la creación usa `0` cuando no se envía. La columna permite `NULL` y valida el rango con un `CHECK`. | `books.rating`, `bookService` |
| **Género** (`genre`) | Categoría libre del libro, por ejemplo «Novela» o «Programación». No es un catálogo cerrado: es texto de hasta 100 caracteres y por defecto vale `General`. | `books.genre` |
| **Nota** (`notes`) | Texto libre asociado a un libro: comentarios, citas o recordatorios. Columna `TEXT`, sin límite práctico en la aplicación. | `books.notes` |
| **Portada** (`cover_url`) | URL de la imagen de cubierta. Es opcional, se guarda como texto de hasta 500 caracteres y el frontend muestra un marcador si está vacía o falla la carga. | `books.cover_url`, `frontend/js/main.js` |
| **Lector** | Persona con cuenta que gestiona su propio catálogo. En la base su rol es `user` por defecto; también puede ser `visitante` (ver abajo) sin perder acceso a sus libros. | `users.role`, `backend/middleware/auth.js` |
| **Administrador** | Usuario con rol `admin`. Puede listar todos los libros, leer, editar o eliminar el de cualquier persona y gestionar usuarios y roles. | `users.role`, `backend/routes/userRoutes.js` |
| **Visitante** | Rol `visitante` disponible en la base y en la API de administración. No es un acceso anónimo: un usuario con este rol inicia sesión y usa las rutas de libros como cualquier lector; la única diferencia práctica es que no es `admin`. | `users.role`, `backend/controllers/userController.js` |
| **Sesión** | Estado del servidor que recuerda quién inició sesión. Se identifica con la cookie `lm.sid` y guarda `{ id, name, email, role }` en `req.session.user`; dura 24 horas por defecto y se persiste en PostgreSQL. | `backend/lib/sessionStore.js`, `backend/controllers/authController.js` |

Términos técnicos que no son del dominio pero se usan en la documentación: **ADR** (registro de decisión de arquitectura, en [`docs/adr/`](adr/)), **endpoint** (par método + ruta de la API) y **seed** (script que crea datos iniciales; aquí solo crea el administrador desde variables de entorno). La **propiedad** de un libro (`books.user_id`) se explica en [ARCHITECTURE.md](ARCHITECTURE.md), sección 6.3.
