# Datos de demostración

`backend/database/seed.js` siembra una biblioteca con vida para que el proyecto
se pueda evaluar apenas se levanta. El script es idempotente, no toca cuentas
existentes y no imprime contraseñas ni hashes.

## Qué siembra

| Recurso      | Cantidad                                        | Detalle                                            |
| ------------ | ----------------------------------------------- | -------------------------------------------------- |
| Usuarios     | 3                                               | 1 administrador y 2 lectores (`user`)              |
| Libros       | 30                                              | 10 por usuario, de literatura universal en español |
| Estados      | 18 leídos, 4 leyendo, 5 por leer, 3 abandonados | distribución coherente por usuario                 |
| Valoraciones | 0 a 5                                           | `0` significa «sin calificar»                      |
| Fechas       | escalonadas                                     | relativas al momento de ejecutar el script         |

Los títulos y autores son reales; las notas son inventadas y verosímiles. No hay
datos personales.
Cada cuenta tiene seis libros leídos. El administrador suma dos en curso, uno
pendiente y uno abandonado; cada lector demo, uno en curso, dos pendientes y uno
abandonado. Los géneros usan la lista que ofrece la interfaz
(`Ficción`, `Ciencia ficción`, `Misterio`, `No ficción`, `Historia`, `Romance`,
`Poesía`, `Terror`, `Fantasía`) para que el formulario de edición siempre
muestre una opción válida.

### Usuarios

| Cuenta        | Correo                     | Rol     | Contraseña                                                   |
| ------------- | -------------------------- | ------- | ------------------------------------------------------------ |
| Administrador | `SEED_ADMIN_EMAIL`         | `admin` | `SEED_ADMIN_PASSWORD`                                        |
| Lectora       | `demo_lectora@example.com` | `user`  | `SEED_DEMO_PASSWORD` o, si está vacía, `SEED_ADMIN_PASSWORD` |
| Lector        | `demo_lector@example.com`  | `user`  | `SEED_DEMO_PASSWORD` o, si está vacía, `SEED_ADMIN_PASSWORD` |

`SEED_ADMIN_PASSWORD` debe tener al menos 12 caracteres; el script falla con un
mensaje claro si falta o es más corta. No hay contraseñas escritas en el código
ni en el repositorio: las credenciales salen de `.env`, y el seed nunca las
imprime. Para separar la clave de los lectores de la del administrador, definí
`SEED_DEMO_PASSWORD`.

Si `SEED_DEMO_USERS=false`, el script crea únicamente el administrador y no
inserta libros, igual que la versión anterior del seed.

## Requisitos

- PostgreSQL 14 o superior (probado en PostgreSQL 16).
- Dependencias de `backend/` instaladas (`npm ci`).
- Esquema aplicado con `backend/database/database.sql`. Si la base ya existía,
  aplicá la migración `backend/database/migrations/001_indices_y_restricciones.sql`.

## Cómo sembrar

Desde `backend/`, con `DB_*` y las variables `SEED_*` configuradas en `.env`:

```powershell
npm run seed
```

La primera ejecución crea 3 usuarios y 30 libros. La segunda no duplica nada:

```text
Semilla completada.
  Usuarios: 3 (creados: 0, ya existentes: 3)
  Libros: 30 (nuevos: 0, ya existentes: 30)
```

Con Docker Compose, el esquema se aplica una sola vez desde
`docker/initdb/01-schema.sql` (copia de `backend/database/database.sql`) y la
semilla se ejecuta dentro del contenedor:

```powershell
.\scripts\docker.ps1 seed
# Equivalente:
docker compose exec app node database/seed.js
```

> Si modificás el esquema, mantené sincronizada la copia de `docker/initdb/`
> con `backend/database/database.sql`; PostgreSQL solo ejecuta ese archivo al
> crear el volumen de datos. El test `backend/test/unit/schemaSync.test.js`
> falla si las tablas, restricciones o índices dejan de coincidir.

## Cómo resetear

```powershell
npm run seed -- --reset-demo
```

El comando borra los usuarios cuyo correo coincide con `demo_*@example.com` y,
por `ON DELETE CASCADE`, todos sus libros; después vuelve a sembrar el catálogo.
Los usuarios con otros correos no se eliminan.

Como el administrador configurado normalmente usa un correo propio
(`admin@example.com` en Docker), sus 10 libros demo sobreviven al reset. El seed
no los duplica gracias al chequeo por `(user_id, title, author)`. Si querés un
reset completo, usá `demo_admin@example.com` como `SEED_ADMIN_EMAIL` o vaciá las
tablas de forma explícita:

```sql
TRUNCATE books, users RESTART IDENTITY CASCADE;
```

> `TRUNCATE` borra **todos** los usuarios y libros, no solo los demo. Usalo solo
> en una base de demostración.

## Cómo funciona la idempotencia

```mermaid
flowchart TD
    A[Inicio] --> B{--reset-demo?}
    B -- Sí --> C[DELETE de usuarios demo_* y CASCADE]
    B -- No --> D[Validar SEED_*]
    C --> D
    D --> E[Crear admin si falta]
    E --> F[Crear demo_lectora y demo_lector si faltan]
    F --> G[Insertar cada libro si no existe user_id + title + author]
    G --> H[COMMIT y resumen]
```

- Usuarios: `INSERT ... ON CONFLICT (email) DO NOTHING`. Si la cuenta ya existe,
  se reutiliza su `id` y **no** se actualizan nombre, correo, rol ni contraseña.
- Libros: `INSERT ... SELECT ... WHERE NOT EXISTS (user_id, title, author)`. Un
  libro editado o borrado a mano puede volver a aparecer al sembrar de nuevo,
  porque el seed garantiza el catálogo demo, no reproduce ediciones.
- Todo ocurre en una transacción: si falla un `INSERT`, no queda una semilla a
  medias.

## Cómo extenderlo

1. Agregá el libro al arreglo `DEMO_BOOKS` de `backend/database/seed.js` con
   `userKey` (`admin`, `lectora` o `lector`), `title`, `author`, `genre`,
   `status`, `rating`, `notes`, `createdDaysAgo` y `updatedDaysAgo`.
2. Respetá las restricciones del esquema:
   - `title` entre 1 y 300 caracteres y no solo espacios;
   - `status` en `por_leer`, `leyendo`, `leido` o `abandonado`;
   - `rating` entero entre 0 y 5;
   - `updated_at` posterior o igual a `created_at` (en el seed,
     `updatedDaysAgo <= createdDaysAgo`).
3. Si agregás un usuario demo, usá el patrón `demo_*@example.com` para que
   `--reset-demo` lo incluya. Mantené las contraseñas fuera del código.
4. Volvé a ejecutar `npm run seed`: solo se insertan las filas nuevas.

## Verificación rápida

```powershell
docker exec -i <contenedor> psql -U postgres -d libreria_pablito -c "SELECT COUNT(*) FROM users;"
docker exec -i <contenedor> psql -U postgres -d libreria_pablito -c "SELECT COUNT(*) FROM books;"
```

Resultado esperado con el catálogo completo: `3` y `30`. Para revisar la
distribución:

```sql
SELECT u.email, b.status, COUNT(*)
FROM users u
JOIN books b ON b.user_id = u.id
GROUP BY u.email, b.status
ORDER BY u.email, b.status;
```

## Migraciones

El esquema inicial vive en `backend/database/database.sql` y las bases creadas
con la versión anterior se actualizan con
`backend/database/migrations/001_indices_y_restricciones.sql`. No hay un
`002_demo.sql`: los datos de demostración viven en `seed.js` como única fuente
de verdad, para no duplicar los 30 libros en SQL y en JavaScript.

## Relación con el esquema

La semilla asume el esquema endurecido:

- `users.email` es único y se guarda en minúsculas (`CHECK email = LOWER(email)`).
- `books.title` admite hasta 300 caracteres y no acepta cadenas vacías.
- `books.status`, `books.rating`, `books.notes`, `books.cover_url` y
  `books.cover_path` son `NOT NULL` con defaults (`por_leer`, `0`, `''`, `''`,
  `''`). La semilla no sube archivos: `cover_path` queda vacío.
- `books.user_id` referencia a `users(id)` con `ON DELETE CASCADE`.
- Los índices `(user_id, updated_at DESC)`, `(user_id, status)` y los funcionales
  sobre `LOWER(title)`/`LOWER(author)` están documentados en
  `backend/database/database.sql`.

Si venías de una base creada con el esquema anterior, aplicá primero la
migración `001_indices_y_restricciones.sql`: normaliza filas legadas y agrega
las restricciones sin renombrar tablas ni columnas.

### Incompatibilidades conocidas

- `rating = NULL` ya no es válido: el código y el formulario usan `0` para «sin
  calificar». Un cliente externo que envíe `null` recibirá un error de base de
  datos hasta que la API lo valide.
- Un título de más de 300 caracteres (o solo espacios) produce un error de
  restricción; el formulario no impone ese límite en el navegador.
- La búsqueda con `LIKE '%texto%'` necesita `pg_trgm` para aprovechar los índices
  GIN. Si la extensión no está disponible, el esquema se aplica igual, avisa con
  `NOTICE` y la búsqueda sigue funcionando con un escaneo secuencial.
