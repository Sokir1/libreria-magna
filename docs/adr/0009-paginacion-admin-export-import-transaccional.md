# 0009. Paginación administrativa, analítica de lectura y exportación/importación transaccional

- Estado: Aceptado
- Fecha: 2026-11-29
- Decisores: mantenedor del proyecto

## Contexto y problema

El panel de administración necesitaba ver el catálogo completo de todos los
usuarios. La solución heredada era `GET /api/books?all=true`: el controlador
pasaba `limit = null` y `bookService.getBooks` omitía `LIMIT`/`OFFSET`, de modo
que una sola petición devolvía todos los libros con el nombre de su dueño. La
respuesta crecía con el catálogo, no tenía una paginación real y el `meta` se
completaba con `page: 1` y `limit: total`. Para un catálogo grande, eso significa
más tiempo de consulta, más memoria en el proceso, más bytes por la red y una
interfaz que no puede saltar a una página concreta.

El resumen de lectura (`GET /api/books/stats`) solo devolvía totales por estado y
el promedio de calificaciones. El dashboard y el perfil necesitaban además los
géneros más frecuentes y los últimos libros terminados; calcularlo en el
navegador obligaba a descargar el catálogo completo y repetir trabajo en cada
visita.

Tampoco había una forma de sacar el catálogo del sistema ni de cargarlo en lote.
La exportación existente era la impresión nativa del navegador, y una importación
sin transacción podía dejar el catálogo a medias si una fila fallaba. La
exportación a CSV, además, debe resistir la inyección de fórmulas: una celda que
empieza con `=`, `+`, `-` o `@` puede ejecutarse al abrir el archivo en una hoja
de cálculo.

El proyecto mantiene SQL directo, servicios con el pool y validación zod
(ADR [0002](0002-postgresql-con-sql-directo.md) y
[0004](0004-arquitectura-en-capas.md)); la solución debe encajar en esas capas,
sin ORM, sin un servicio de analítica externo y sin romper el contrato del CRUD.

## Decisión

### 1. Paginación de servidor para el catálogo, con alcance administrativo

`GET /api/books` y `GET /api/books/search` aceptan:

| Parámetro | Regla |
| --- | --- |
| `page` | Entero de 1 a 1 000 000; por defecto 1. |
| `limit` | Entero de 1 a 100; por defecto 20. |
| `scope` | `mine` (por defecto) o `all`. `all` solo se honra si la sesión tiene rol `admin`. |
| `q` / `search` | Texto de hasta 100 caracteres; `search` es el alias que usa el panel. Si llegan ambos, gana `q`. |
| `status` | `por_leer`, `leyendo`, `leido` o `abandonado`. |
| `sort` | `updated_at`, `title`, `author` o `rating`. |
| `order` | `asc` o `desc`. |
| `all` | **En desuso.** Se acepta como alias de `scope=all`, pero ya no desactiva la paginación. |

Reglas de comportamiento:

- Para un lector común, `scope=all` y `all=true` se ignoran: solo ve sus libros.
- `all=true` responde con `Deprecation: true` y
  `Warning: 299 - "all está en desuso; usá scope=all con page y limit"`. La
  paginación sigue aplicándose.
- `bookService.getBooks` siempre construye `COUNT(*)` y la consulta de filas con
  los mismos filtros, y agrega `LIMIT $n OFFSET $n+1`. Desaparece la rama
  `limit === null`.
- El controlador responde `{ data, meta, books }`; `meta` es
  `{ page, limit, total, totalPages }` y `totalPages` se calcula con
  `Math.ceil(total / limit)`. Una página posterior a la última devuelve
  `data: []` con el `meta` real.
- El panel de administración migró de `all=true` a
  `scope=all&page=...&limit=...&search=...&status=...`.

### 2. Analítica de lectura en una sola consulta

`GET /api/books/stats` mantiene una única sentencia SQL, con agregados `FILTER`
y subconsultas `json_agg` para los datos que antes se calculaban en el cliente:

- `COUNT(*) FILTER (WHERE status = ...)` para los cuatro estados;
- `AVG(rating) FILTER (WHERE rating > 0)` para el promedio;
- una subconsulta de hasta cinco géneros agrupados por cantidad descendente y
  nombre ascendente;
- una subconsulta de hasta cinco libros con estado `leido`, ordenados por
  `updated_at DESC, id DESC`.

La respuesta cambia a:

```json
{
  "stats": {
    "totalBooks": 30,
    "byStatus": {
      "por_leer": 12,
      "leyendo": 5,
      "leido": 10,
      "abandonado": 3
    },
    "averageRating": 4.2,
    "topGenres": [{ "genre": "Ficción", "count": 8 }],
    "recentCompleted": [
      {
        "id": 7,
        "title": "Cien años de soledad",
        "author": "Gabriel García Márquez",
        "genre": "Ficción",
        "rating": 5,
        "status": "leido",
        "cover_url": "",
        "updated_at": "2026-01-20T18:30:00.000Z"
      }
    ]
  }
}
```

- `byStatus` incluye siempre las cuatro claves, con `0` cuando no hay libros.
- `averageRating` es un número con un decimal; `0` si no hay calificaciones
  mayores que cero.
- `topGenres` devuelve hasta cinco elementos `{ genre, count }`.
- `recentCompleted` devuelve hasta cinco libros, no páginas ni todo el catálogo.
- Las claves antiguas `total`, `leidos`, `leyendo`, `por_leer`, `abandonados` y
  `promedio_rating` dejan de ser el contrato canónico. El dashboard, el perfil y
  la documentación se actualizan en el mismo cambio.

### 3. Exportación JSON y CSV segura para fórmulas

`GET /api/books/export?format=json|csv` descarga todos los libros del usuario
autenticado, sin paginar, porque es una acción explícita de exportación:

- `format` es `json` (por defecto) o `csv`; otro valor responde `400`.
- El alcance es siempre el usuario de la sesión; no existe exportación global
  para administradores.
- JSON responde `Content-Disposition: attachment; filename="libros-magna.json"` y
  `{ "books": [...] }`.
- CSV responde `Content-Type: text/csv; charset=utf-8` y
  `Content-Disposition: attachment; filename="libros-magna.csv"`.
- La cabecera y el orden de columnas son estables:
  `id,title,author,genre,status,rating,notes,cover_url,created_at,updated_at`.
- Cada celda se entrecomilla si contiene coma, comilla, retorno de carro o salto
  de línea; las comillas internas se duplican. Las filas se separan con `LF` y no
  se agrega BOM.
- **Mitigación de inyección de fórmulas:** todo valor que empiece con `=`, `+`,
  `-`, `@`, tabulador o retorno de carro se exporta con un apóstrofo delante
  (`'=SUM(...)`, `'+51 999`). Es la mitigación estándar para CSV abierto en
  hojas de cálculo; el JSON conserva el valor original.

### 4. Importación por lote, validada y transaccional

`POST /api/books/import` recibe un **arreglo JSON** de hasta 100 libros:

- Cada elemento se valida con el mismo esquema `libroCrear` que el alta
  individual; los valores por defecto (`genre`, `status`, `rating`, `notes`,
  `cover_url`) se aplican igual.
- Los campos desconocidos se descartan; en particular, `user_id` del cuerpo se
  ignora y el dueño siempre es `req.session.user.id`.
- La validación completa ocurre antes de abrir la transacción. Un cuerpo que no
  sea un arreglo, un elemento inválido o más de 100 libros responde `400`.
- `bookService.importBooks` pide un cliente al pool, ejecuta `BEGIN`, inserta con
  `INSERT ... RETURNING *` reutilizando el SQL del alta, hace `COMMIT` y libera el
  cliente en `finally`. Si cualquier inserción falla, ejecuta `ROLLBACK` y
  propaga el error; no quedan filas parciales.
- La respuesta es `201 { "importedCount": N, "books": [...] }`.
- La ruta exige sesión y pasa por el guard CSRF y por el limitador de escritura
  de libros, como cualquier `POST` de `/api/books`.

No se implementa importación de CSV en esta decisión; el formato de intercambio
de entrada es JSON. Exportar a CSV y volver a importarlo requeriría un parser,
reglas de tipos y una validación distintas.

## Consecuencias

### Positivas

- El panel de administración deja de descargar el catálogo completo en una sola
  respuesta. El tiempo y la memoria quedan acotados por `limit` (máximo 100).
- La paginación administrativa conserva búsqueda, filtro por estado y orden, y
  devuelve `total` y `totalPages` para navegar sin cálculos locales.
- El dashboard obtiene los géneros y los últimos terminados en la misma consulta
  que los totales, sin descargar libros ni hacer N+1.
- La exportación CSV neutraliza fórmulas antes de que el archivo llegue a una
  hoja de cálculo; el orden de columnas es estable y verificable.
- La importación es atómica: una fila inválida o un error de base no deja un
  lote a medias. El tope de 100 evita transacciones inmensas y respuestas
  gigantes.
- Todo se resuelve con SQL parametrizado y las capas existentes; no se agrega una
  dependencia ni un servicio de analítica.

### Negativas

- La paginación por `OFFSET` se vuelve más costosa en páginas muy profundas: la
  base recorre y descarta las filas anteriores. Un catálogo enorme pediría
  *keyset pagination* o un cursor, que cambiaría el contrato `page`/`total`.
- Cada listado ejecuta dos consultas (`COUNT(*)` y filas). El `total` puede
  cambiar entre una y otra si hay escrituras concurrentes; para una consistencia
  estricta haría falta una transacción `REPEATABLE READ READ ONLY`, hoy no
  necesaria.
- Las claves de `/api/books/stats` cambian y rompen a un cliente que leyera
  `total` o `promedio_rating`. El frontend y la documentación se actualizan, pero
  un consumidor externo debe migrar.
- `all=true` queda como deuda de transición: se acepta, avisa y pagina, pero
  conviene retirarlo cuando ya no queden clientes antiguos.
- La exportación sigue siendo una descarga completa y se construye en memoria;
  con catálogos muy grandes haría falta streaming o un trabajo asíncrono. No hay
  límite de filas para exportar.
- El apóstrofo del CSV modifica el valor exportado y no es reversible por la
  propia aplicación. Es una defensa deliberada; para conservar el dato exacto
  está el JSON.
- La importación no es idempotente: reintentar el mismo lote puede duplicar
  libros. No hay clave de idempotencia ni detección de duplicados por
  título/autor.
- El `INSERT ... RETURNING *` por fila es simple y devuelve los ids, pero no es
  la vía más rápida para 100 filas; un `COPY` o un `INSERT` múltiple sería una
  optimización futura.

### Neutrales

- El orden de rutas se mantiene explícito: `/export` e `/import` se declaran antes
  de `/:id` para que no se interpreten como identificadores.
- `q` sigue siendo el nombre histórico; `search` es un alias y no un segundo
  parámetro con reglas distintas.
- El alcance `mine` es el valor por defecto; un administrador debe pedir
  `scope=all` de forma explícita.
- La exportación no pagina, pero es una acción de descarga, no el listado del
  panel; la paginación del listado no se relaja.

## Alternativas consideradas

- **Keyset/cursor pagination.** Mejor rendimiento en páginas profundas, pero el
  contrato deja de tener `page` y `totalPages` y complica los enlaces del panel.
  Se puede evaluar si el catálogo crece.
- **Mantener `all=true` sin paginar y optimizar la consulta.** Evita cambios de
  contrato, pero el problema de memoria y tamaño de respuesta sigue; además el
  panel no puede pedir una página concreta. Se descartó.
- **Paginación solo en el cliente.** El servidor seguiría enviando todo; no
  resuelve el costo real. Se descartó.
- **Estadísticas en el cliente a partir del catálogo.** Fuerza a descargar todo
  el catálogo y repite el cálculo en cada visita; contradice la decisión de
  paginar.
- **Vista materializada o tabla de agregados.** Acelera consultas muy grandes,
  pero agrega refresco, invalidación y esquema. Con una consulta y los índices
  actuales alcanza.
- **Exportación en streaming o asíncrona.** Más adecuada para catálogos enormes,
  pero agrega complejidad de jobs y almacenamiento; hoy la descarga directa es
  suficiente.
- **Rechazar valores que empiecen con fórmula.** Evita el apóstrofo, pero impide
  exportar títulos legítimos como `+51 999` o `-Menos`; se prefirió neutralizar.
- **Importación fila por fila sin transacción.** Devuelve respuesta antes y deja
  parcialidades; no es aceptable para un lote.
- **Importación con `COPY` o `INSERT` múltiple.** Más rápida, pero exige otra
  forma de validar y devolver ids; se puede optimizar más adelante.
- **Importación de CSV.** Requiere parser, detección de tipos y manejo de la
  ambigüedad de comillas; el JSON ya es el formato natural de la API.

## Referencias

- `backend/controllers/bookController.js`: `getBooks`, `searchBooks`,
  `getStats`, `exportBooks`, `importBooks`.
- `backend/services/bookService.js`: paginación, `getStats`, `getBooksForExport`,
  `filasACSV`, `neutralizarFormula`, `importBooks`.
- `backend/schemas/books.js` y `backend/schemas/comunes.js`: `scope`,
  `search`, `format`, `importacionLibros` y límites.
- `backend/routes/bookRoutes.js`: orden de `/export`, `/import` y `/:id`.
- `backend/controllers/helpers.js`: `metaPaginacion` y `responderLista`.
- `frontend/js/admin.js`, `frontend/js/books.js`, `frontend/js/profile.js` y
  `frontend/pages/admin.html`: consumo del alcance, paginación y estadísticas.
- `backend/test/unit/bookService.test.js`,
  `backend/test/unit/schemas.test.js` y
  `backend/test/integration/books.test.js`.
- `docs/API.md` y `docs/openapi.yaml`: contrato de los endpoints.
- ADR [0004](0004-arquitectura-en-capas.md) y `docs/ARCHITECTURE.md`, sección 4.
