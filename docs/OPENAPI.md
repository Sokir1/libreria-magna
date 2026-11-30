# Documentación interactiva de la API · OpenAPI 3.1

La especificación canónica vive en [`docs/openapi.yaml`](openapi.yaml) y se
sirve desde el mismo proceso Express:

| Recurso                | URL                                   |
| ---------------------- | ------------------------------------- |
| Swagger UI             | <http://localhost:3000/api/docs>      |
| Especificación en JSON | <http://localhost:3000/api/docs.json> |
| Especificación en YAML | [`docs/openapi.yaml`](openapi.yaml)   |

Cubre 30 operaciones: los 27 endpoints de [`docs/API.md`](API.md), incluidos los
cuatro de la lista de deseos, `GET /api/csrf-token` y los dos endpoints de
documentación. Estos tres últimos están mencionados al final del resumen de rutas
de la referencia escrita. Los endpoints operativos `GET /api/ready` y
`GET /api/metrics` también están documentados y el test `openapiContract.test.js` verifica que la spec y las rutas
montadas en Express coincidan.

## Cómo abrir la UI

1. Configurá `backend/.env` a partir de `backend/.env.example` y levantá el
   servidor con `npm start` desde `backend/`.
2. Abrí <http://localhost:3000/api/docs> en el navegador.
3. Para probar endpoints con sesión, iniciá sesión desde la aplicación
   (`/login.html`) en la misma pestaña o usá `POST /api/auth/login` desde la
   propia UI.
4. La UI pide el token CSRF automáticamente antes de cada `POST`, `PUT` o
   `DELETE` y lo envía en `x-csrf-token`. Si preferís hacerlo a mano, ejecutá
   `GET /api/csrf-token`, copiá el valor y pegalo en **Authorize → csrfToken**.
   La cookie de sesión `lm.sid` se envía sola por ser el mismo origen.

`/api/docs` y sus recursos estáticos se montan antes del limitador global, así
que abrir la UI no consume el cupo de 300 peticiones cada 15 minutos. Las
peticiones de "Try it out" sí pasan por los limitadores normales.

## Cómo validar la spec

Desde la raíz del repositorio, con red disponible:

```powershell
npx -y @redocly/cli@latest lint docs/openapi.yaml
```

Si Redocly no está disponible, una alternativa es:

```powershell
npx -y swagger-cli validate docs/openapi.yaml
```

Y si no hay red ni paquetes instalables, siempre se puede comprobar que el
YAML parsea y que las claves mínimas existen:

```powershell
cd backend
node -e "const fs=require('fs'); const YAML=require('yaml'); const s=YAML.parse(fs.readFileSync('../docs/openapi.yaml','utf8')); if(s.openapi!=='3.1.0'||!s.paths||!s.components) throw new Error('spec incompleta'); console.log('OK:', Object.keys(s.paths).length, 'rutas');"
```

La validación de Redocly es la recomendada porque además revisa referencias
`$ref`, ejemplos y reglas de estilo. Con el servidor local y los 302 de OAuth
emite avisos esperados (no errores): el servidor `localhost` es el de
desarrollo y el flujo de Google no tiene una respuesta 2XX. El arranque del
servidor también falla con un mensaje claro si `docs/openapi.yaml` no existe o
no es un documento 3.1.

## Cómo mantenerla al agregar un endpoint

1. **Leé el código real** antes de documentar: `routes/*.js` define método,
   ruta, middleware de sesión/rol y validación; `schemas/*.js` define límites,
   enums y defaults; `controllers/*.js` define la forma exacta de la respuesta.
2. **Agregá la operación** bajo `paths` con `tags`, `operationId` único,
   `summary`, `description`, parámetros con `schema`/`example`/`enum`,
   `requestBody` con un `example` realista y todas las respuestas posibles.
3. **Reutilizá componentes**: `components.responses.Validacion`,
   `NoAutorizado`, `Prohibido`, `NoEncontrado`, `DemasiadasPeticiones` y
   `ErrorInterno`; `components.parameters.Pagina` y `Limite`; y los esquemas
   `Libro`, `Usuario`, `RespuestaError`, `PaginaLibros`, etc.
4. **Marcá la seguridad correctamente**:
   - pública: `security: []`;
   - solo sesión: `security: [{ cookieAuth: [] }]`;
   - sesión + mutación: `security: [{ cookieAuth: [], csrfToken: [] }]`;
   - mutación pública (registro, login, logout): `security: [{ csrfToken: [] }]`.
5. **Actualizá `docs/API.md`** en el mismo cambio si el contrato cambió; la
   spec y la referencia escrita no deben divergir.
6. **Reiniciá el servidor** (la spec se lee al arrancar) y validá:

   ```powershell
   npx -y @redocly/cli@latest lint docs/openapi.yaml
   cd backend
   node -e "process.env.SESSION_SECRET='x'.repeat(40); const app=require('./app'); const s=app.listen(0, async()=>{const p=s.address().port; const r=await fetch('http://127.0.0.1:'+p+'/api/docs/'); console.log('docs', r.status); const j=await fetch('http://127.0.0.1:'+p+'/api/docs.json'); console.log('json', j.status, (await j.text()).length); s.close();});"
   ```

7. **Probá la UI** en `/api/docs`: la operación nueva debe aparecer en su tag,
   con ejemplos y el botón "Try it out" funcionando.
