# 0002. PostgreSQL con `pg` y SQL directo, sin ORM

- Estado: Aceptado
- Fecha: 2026-11-28
- Decisores: mantenedor del proyecto

## Contexto y problema

El dominio persistente son dos tablas: `users` y `books`. Las consultas son listados por propietario, búsqueda por título o autor, estadísticas agregadas y CRUD. El esquema ya define las reglas importantes en PostgreSQL: `UNIQUE` sobre `users.email`, `CHECK` sobre `role` y `status`, `CHECK` de `rating` entre 0 y 5, clave foránea con `ON DELETE CASCADE` e índices sobre `user_id`, `status` y `email`.

El proyecto usa `pg` como driver. La pregunta es si incorporar un ORM o un query builder para mapear las filas a objetos y gestionar migraciones. Un ORM reduciría el SQL manual y daría tipado si se suma TypeScript, pero también añadiría una capa de abstracción, un esquema paralelo y una curva de aprendizaje para quien lee el repositorio.

El contexto es un proyecto pequeño, sin migraciones automatizadas, con despliegue local y una base que se crea con un archivo SQL. La legibilidad del SQL real y la cantidad de dependencias pesan más que la comodidad de un modelo declarativo.

## Decisión

Se usa **PostgreSQL con `pg` y SQL directo**, centralizado en la capa de servicios:

- `backend/config/db.js` crea un único `Pool` con `host`, `port`, `user`, `password` y `database` tomados de variables de entorno, con valores por defecto para desarrollo local.
- Todos los servicios (`authService`, `bookService`) reciben el pool y ejecutan `pool.query` con **parámetros posicionales** (`$1`, `$2`, ...). No se interpola entrada del usuario en el texto SQL.
- Las filas se devuelven tal como las entrega `pg`; no hay mapeo a clases ni camelCase automático. El frontend consume las mismas claves que las columnas (`cover_url`, `user_id`, `promedio_rating`).
- El esquema se versiona en `backend/database/database.sql` y se aplica manualmente con `psql`. Los cambios de esquema se hacen en ese archivo, no en un ORM.
- Las reglas que pueden expresarse en la base (enum de roles y estados, rango de rating, unicidad de email, borrado en cascada) se dejan en la base. La validación de la aplicación es complementaria, no la única barrera.

## Consecuencias

### Positivas

- El SQL es visible y revisable; no hay consultas generadas que oculten un `JOIN` o un `ORDER BY`.
- Menos dependencias y menos configuración: no hay cliente generado, archivo de esquema propio del ORM ni comando de migración que aprender.
- Los errores de PostgreSQL llegan con su código y mensaje, lo que facilita depurar restricciones.
- Las consultas parametrizadas evitan inyección SQL en los filtros actuales, incluida la búsqueda con `LIKE`.
- El pool es explícito y se puede cerrar en pruebas (`pool.end()`).

### Negativas

- No hay tipado de filas ni de columnas: un cambio de esquema no rompe la compilación.
- El mapeo y las conversiones son manuales (`parseInt`, `parseFloat(...).toFixed(1)`, `userId` numérico).
- No hay migraciones incrementales ni control de versiones del esquema más allá del archivo completo; un cambio en producción requiere intervención manual.
- Las pruebas de servicios necesitan una base real o `pg-mem`; hoy no existen.
- Hay SQL repetido entre `findUserByEmail`, `findUserById`, `getAllUsers` y `updateUserRole`, y no hay una capa de repositorio que lo unifique.
- La lógica de negocio y el acceso a datos comparten archivo en los servicios.

### Neutrales

- La regla «solo los servicios tocan el pool» es la barrera que evita dispersar SQL. Tiene dos excepciones conocidas: `config/passport.js` y `database/seed.js`.

## Alternativas consideradas

- **Prisma**: excelente tipado y migraciones, pero exige generar un cliente, mantener `schema.prisma` y sumar un paso de build al backend; para dos tablas resulta desproporcionado.
- **Sequelize**: ORM maduro, pero agrega modelos, asociaciones y una semántica propia que oculta el SQL; su mantenimiento y sus dependencias son mayores.
- **Knex**: query builder intermedio, con migraciones integradas; reduciría la repetición sin llegar a un ORM, pero añade una dependencia y una forma de escribir consultas que hoy no se necesita.
- **Drizzle**: tipado ligero y cercano a SQL, pero requiere TypeScript o un esquema declarativo adicional y no está configurado en el proyecto.
- **Repositorio manual sobre `pg`**: sería una capa extra para dos tablas; se puede introducir más adelante si las consultas crecen.

## Referencias

- `backend/config/db.js`
- `backend/services/authService.js`
- `backend/services/bookService.js`
- `backend/database/database.sql`
- `docs/ARCHITECTURE.md`, secciones 4 y 5.
