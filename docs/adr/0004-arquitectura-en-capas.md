# 0004. Arquitectura en capas: routes, controllers y services

- Estado: Aceptado
- Fecha: 2026-11-28
- Decisores: mantenedor del proyecto

## Contexto y problema

La API tiene 18 endpoints repartidos en tres dominios: autenticación, libros y usuarios. Sin una separación explícita, es fácil terminar con `app.js` lleno de handlers, consultas SQL mezcladas con respuestas HTTP y verificaciones de permisos duplicadas. Eso vuelve difícil responder preguntas básicas: ¿dónde se valida un cuerpo?, ¿dónde se decide un `403`?, ¿dónde se ejecuta SQL?

El proyecto es pequeño, pero se lee como pieza de portafolio. La estructura debe permitir que alguien encuentre un endpoint en segundos y que las pruebas puedan aislar una capa sin levantar todo el servidor. También debe dejar claro dónde agregar una regla nueva sin copiarla en varios lugares.

Las alternativas van desde concentrar todo en `app.js` hasta una arquitectura hexagonal con repositorios, casos de uso e inyección de dependencias. La segunda sería más rigurosa, pero para dos tablas y tres dominios agrega archivos y ceremonia que no se justifican todavía.

## Decisión

Se organiza el backend en **tres capas con dependencia unidireccional**:

1. **`backend/routes`**: declara método y ruta, aplica middleware (`requireAuth`, `requireAdmin`) y delega en un controlador. No valida cuerpos ni consulta la base.
2. **`backend/controllers`**: lee `req.params`, `req.query` y `req.body`; valida lo mínimo; decide códigos HTTP; llama a uno o más servicios; compone el JSON. No importa el pool de `pg`.
3. **`backend/services`**: contiene la lógica y el acceso a datos. Es el único lugar de la aplicación que importa `config/db` y ejecuta SQL parametrizado. No conoce `req` ni `res`.

Reglas asociadas:

- La dependencia permitida es **routes → controllers → services → config/db**; nunca al revés.
- `backend/middleware/auth.js` es una guarda transversal que depende solo de la sesión.
- `backend/app.js` es el punto de composición: monta middlewares, routers, estáticos, páginas y el manejador de errores.
- Los controladores asíncronos usan `try/catch` y `next(err)` para delegar en el manejador global.
- La autorización se divide: el router decide autenticación/rol; el controlador decide propiedad del recurso.
- Las rutas literales `/search` y `/stats` se registran antes de `/:id` para que no se confundan con identificadores.

Esta estructura se mantiene mientras el dominio siga siendo pequeño. Si aparecen reglas de negocio reutilizables o transacciones complejas, se evaluará una capa de repositorio o casos de uso con un ADR nuevo.

## Consecuencias

### Positivas

- Encontrar un endpoint es mecánico: ruta → controlador → servicio.
- El SQL está concentrado en dos archivos; una revisión de seguridad de consultas tiene un alcance acotado.
- Los controladores no dependen de Express para la lógica de datos, lo que facilita probarlos con objetos `req`/`res` simulados.
- Las guardas de autenticación se declaran una vez y se reutilizan; no hay comprobaciones de sesión dispersas.
- La regla de dependencia es fácil de explicar y de revisar en un pull request.

### Negativas

- Hay duplicación de estructura: un archivo de ruta, uno de controlador y uno de servicio por dominio.
- La lógica de propiedad de un libro se repite en `getBookById`, `updateBook` y `deleteBook`; no hay una función común.
- No hay inyección de dependencias: los servicios importan el pool directamente, lo que complica reemplazarlo en pruebas unitarias sin módulos simulados.
- Algunos controladores mezclan validación, reglas de presentación y mapeo de errores de base de datos.
- Las excepciones a la regla (`config/passport.js` consulta el pool; `database/seed.js` también) debilitan el principio si no se documentan.
- La capa de servicios no distingue entre lógica de negocio y repositorio; con más entidades habría que separarla.

### Neutrales

- La estructura es la habitual de un proyecto Express pequeño; no pretende ser arquitectura hexagonal ni DDD.

## Alternativas consideradas

- **Todo en `app.js`**: menos archivos y arranque más rápido, pero los handlers crecerían y mezclarían SQL, validación y HTTP; no escala ni para dos tablas.
- **MVC con controladores «gordos»**: controladores que también consultan la base; se evita la capa de servicios, pero las consultas quedan pegadas a Express y se duplican entre rutas.
- **Repositorios + casos de uso + inyección**: mejor aislamiento y testeabilidad, pero requiere interfaces, contenedor o factories y más archivos; hoy no hay suficiente complejidad.
- **Módulos por dominio (auth, books, users) con router, servicio y repositorio juntos**: agrupa por feature y facilita el crecimiento, pero se aleja de la estructura simple que ya entiende el proyecto y complica la navegación inicial.
- **Arquitectura hexagonal completa**: excesiva para 18 endpoints y dos tablas.

## Referencias

- `backend/routes/*.js`
- `backend/controllers/*.js`
- `backend/services/*.js`
- `backend/app.js`
- `docs/ARCHITECTURE.md`, sección 5.
