# Engineering case study · Librería Magna

A personal-library web application built as a portfolio project with an unusual
constraint for its size: no ORM, no frontend framework, no bundler, and no test
framework beyond `node:test`. What follows is the reasoning behind those choices,
the parts that held up, and the debt that is still visible in the code.

- Repository: [Librería Magna](../README.en.md) · Spanish README: [README.md](../README.md)
- Stack: Node.js 22, Express 4, PostgreSQL 16, vanilla HTML/CSS/JS, Docker Compose
- Tests: 385 cases (323 database-free, 62 PostgreSQL integration) plus 11 browser E2E tests

## 1. Problem and constraints

The product is small on purpose: one person's catalogue, four reading states,
ratings, notes, an administrator view and an optional Google login. A personal
library does not need a SPA, a build pipeline or an ORM, and adding them would
hide the engineering decisions that are actually interesting at this scale.

The design constraints were:

1. **One deployable process.** Express serves the JSON API, the HTML pages and the
   static assets. PostgreSQL is the only external dependency.
2. **A schema you can read.** The data model is two domain tables plus an audit
   table and a handful of constraints; migrations are plain SQL applied with `psql`.
3. **A frontend a newcomer can open.** No transpiler, no `node_modules` in the
   browser, no CDN at runtime.
4. **Security treated as a feature, not a wrapper.** CSRF, rate limits, CSP,
   session storage and error handling are part of the request pipeline and have
   tests.
5. **Evidence over assertion.** Every claim in the docs maps to a file that can be
   opened, a command that can be run, or a test that can fail.

## 2. Layering with raw SQL

The backend is split into four directories with a single dependency direction:

```text
routes/ ──▶ controllers/ ──▶ services/ ──▶ config/db.js ──▶ pg Pool ──▶ PostgreSQL
   │              │
   └─ middleware/ └─ schemas/ (zod)
```

| Layer                  | Owns                                                            | Does not own                |
| ---------------------- | --------------------------------------------------------------- | --------------------------- |
| `backend/routes`       | HTTP method, path, `requireAuth`/`requireAdmin`, zod validation | Business decisions          |
| `backend/controllers`  | Reading `req`, choosing status codes, composing JSON            | SQL, pool access            |
| `backend/services`     | Business rules and parameterized SQL                            | `req`/`res`, HTTP semantics |
| `backend/config/db.js` | The `pg` pool and its test seams                                | Domain rules                |

`backend/app.js` is the composition root: it mounts the middleware in a deliberate
order, wires the routers and owns the central error handler. The rule is enforced
by review and by the shape of the modules — a controller that imports the pool
would be obvious in a diff.

The deliberate exception list is short and documented: `config/passport.js` queries
the pool directly in the Google strategy, `database/seed.js` uses it as an
operational script, and `/api/health` plus HTML page delivery are handled in
`app.js` without a controller.

### 2.1 What "no ORM" actually means here

Every query uses `$n` placeholders. Dynamic fragments are built from whitelists,
never from client input:

<!-- prettier-ignore -->
```js
const COLUMNAS_ORDEN = Object.freeze({
  updated_at: 'b.updated_at',
  title: 'b.title',
  author: 'b.author',
  rating: 'b.rating',
});
```

`sort` is resolved through that object; `order` collapses to `ASC` or `DESC`.
Search terms go through `escaparLike`, which escapes `\`, `%` and `_`, and the SQL
uses `ILIKE ... ESCAPE '\'`, so a query containing `%` is treated literally. Page
and limit are clamped by `normalizarPaginacion` to `page >= 1` and
`1 <= limit <= 100`.

Ownership is resolved in the same statement that fetches the row:

```sql
WHERE b.id = $1 AND ($2::boolean OR b.user_id = $3::integer)
```

The same predicate shape appears in `UPDATE` and `DELETE`. If no row matches, the
controller returns `404` — not `403`. That is a deliberate information-disclosure
choice: a user should not be able to probe for the existence of other people's
books. The administrator's `es_admin` flag turns the predicate into a tautology
without a second query.

Two costs come with raw SQL, and both are visible:

- **No automatic schema mapping.** A column rename is a manual search across
  `services/` and `database/`. The two-table model keeps that affordable; a larger
  model would justify a query builder or typed rows.
- **Pagination consistency.** `getBooks` runs `COUNT(*)` and then the page query
  with the same filters. Under concurrent writes the total can disagree with the
  page. The current operations touch a single table and are atomic, so the team
  accepted it; a strict snapshot would need `REPEATABLE READ READ ONLY`.

What raw SQL buys is legibility: the ownership predicate, the `COUNT(*) FILTER`
aggregation behind `/api/books/stats`, and the indexes that support them are all in
one place, with no generated SQL to reverse-engineer.

### 2.2 Schema as a contract

The schema carries rules that validate at the boundary even if a bug bypasses the
service layer: `CHECK (rating BETWEEN 0 AND 5)`, the four reading states, a
lowercase-email constraint, `ON DELETE CASCADE` from users to books, a title-length
check, and expression/GIN indexes for `LOWER(title)`, `LOWER(author)` and `pg_trgm`
search. `updated_at` is maintained explicitly by `bookService.updateBook`; there is
no trigger, which is honest for single-table writes and would need revisiting with
audit or multi-table operations.

## 3. An OpenAPI contract with a working console

The API is documented three ways, from one source:

1. **`docs/openapi.yaml`** — the canonical specification, OpenAPI **3.1.0**, with
   **38 operations across 30 paths**, including `/api/ready` and `/api/metrics`.
2. **`/api/docs`** — Swagger UI served by `routes/docsRoutes.js`, and
   **`/api/docs.json`** for the raw document.
3. **`docs/API.md`** — the narrative reference: conventions, status codes,
   pagination and per-endpoint payloads.

`docsRoutes.js` reads and parses the YAML once at startup and refuses to boot if it
is not a 3.1 document. That turns a stale spec into a startup failure instead of a
silently broken docs page. Swagger is mounted _before_ the global rate limiter, so
loading the UI and its assets does not consume the API quota.

Swagger UI would otherwise be unable to use the mutating endpoints, because the API
requires a CSRF header. The docs route installs a request interceptor that fetches
`/api/csrf-token` and attaches `x-csrf-token` to non-GET requests, mirroring
`frontend/js/api.js`. Documentation that cannot execute is documentation that drifts;
this one can call the real API.

## 4. Security as a request pipeline

The middleware order in `backend/app.js` is the design:

1. Disable `X-Powered-By` and configure `trust proxy`.
2. `helmet` (CSP, CORP, referrer policy, HSTS in production), compression,
   `cookie-parser`.
3. `pino-http` assigns `req.id` and the `X-Request-Id` response header; the
   Prometheus middleware then records every response by method, route and status.
4. Swagger UI and `/api/docs.json`, mounted before the global limiter.
5. Global limit: 300 requests per IP per 15 minutes.
6. JSON and URL-encoded parsers capped at 100 KB.
7. `express-session` (`lm.sid`, PostgreSQL store) and Passport.
8. `GET /api/csrf-token`, then the CSRF guard for mutating methods.
9. Static `/css`, `/js`, `/assets` with ETag and a one-day cache in production.
10. API routers: liveness, operational routes (`/api/ready`, `/api/metrics`), then
    the business routers with their own limits and a JSON 404 for `/api/*`.
11. HTML pages and the final 404.
12. The central error handler.

The error handler respects `err.status`/`err.statusCode`, maps body-parser failures
to readable 400 messages, hides internal 5xx messages in production, and always
returns `{ error, requestId }`. That `requestId` is the same one in the pino log
line, so a screenshot of an error can be traced to a log entry without guessing.

### 4.1 CSRF without a session fork

The API uses a double-submit cookie:

- `GET /api/csrf-token` returns `{ csrfToken }` and sets the `lm.csrf` cookie
  (`httpOnly`, `SameSite=Lax`, `Secure` in production, `Cache-Control: no-store`).
- Every `POST`, `PUT`, `PATCH` and `DELETE` must repeat the token in
  `x-csrf-token`.
- The CSRF secret is derived from the session secret rather than reused directly:

<!-- prettier-ignore -->
```js
const secretoCsrf = crypto
  .createHash('sha256')
  .update(`${config.sessionSecret}:csrf-v1`)
  .digest('hex');
```

The emitter has a recovery path: if the cookie was signed with an older secret and
`generateToken` raises `EBADCSRFTOKEN`, it regenerates the token instead of leaving
the client in a permanent 403 loop. Exemptions are explicit — `/api/csrf-token`,
`/api/health` and the Google callback — and `NODE_ENV=test` disables verification so
the HTTP suite can exercise routes without a browser.

The cost is client complexity, paid once: `frontend/js/api.js` fetches the token,
attaches it to mutations and retries once when a 403 indicates a CSRF problem.
Swagger UI repeats it in its interceptor. Every new client must do the same, and
that is documented in `docs/OPERACION.md` instead of left implicit.

### 4.2 Limits, sessions and secrets

| Control           | Implementation                                                                        |
| ----------------- | ------------------------------------------------------------------------------------- |
| Global rate limit | 300 requests / IP / 15 min                                                            |
| Login             | 5 failed attempts / 15 min (`skipSuccessfulRequests`)                                 |
| Registration      | 10 / IP / hour                                                                        |
| Book writes       | 60 / IP / 15 min, only `POST`/`PUT`/`DELETE`                                          |
| Password hashing  | `bcrypt`                                                                              |
| Session store     | `connect-pg-simple`, table created on first use, expired rows pruned every 15 min     |
| Session cookie    | `lm.sid`, `httpOnly`, `sameSite=lax`, `secure` in production, 24 h default            |
| Session hardening | id regenerated on login/registration/Google; role, name and email reloaded from PostgreSQL on every protected request |
| Metrics access    | `/api/metrics` requires an `admin` session or `METRICS_TOKEN` (Bearer or `x-metrics-token`) |
| Log redaction     | `cookie`, `authorization`, `x-csrf-token`, `set-cookie`, `req.body.password`          |
| Google OAuth      | Registered only when both credentials exist; `/api/auth/google` returns 503 otherwise |

The 429 handler returns `{ error, requestId }` plus the standard `RateLimit-*` and
`Retry-After` headers. In `NODE_ENV=test` the limits are disabled to keep the suite
deterministic.

## 5. A frontend with no build step

`frontend/` contains nine HTML pages, two CSS files and eight JavaScript files.
There is no npm dependency in the browser, no JSX, no CSS pipeline. The trade-off is
more discipline in the source files and no framework ergonomics; the benefit is that
"open the page and read the code" is still true.

- **Design tokens.** Colours, typography, radii and motion live as
  custom properties in `:root`; `[data-theme="dark"]` swaps the palette. A tiny
  `tema-inicial.js` applies the stored preference before paint to avoid a light
  flash, and the choice is persisted while respecting `prefers-color-scheme` on the
  first visit.
- **Warm dark theme.** `dark-theme.css` adds the ambience — a sepia-filtered
  classical artwork layer and a gradient veil — without changing component rules.
- **Accessibility.** `lang="es"`, one `h1` per page, a "skip to content" link,
  visible 2 px focus rings, `aria-live` announcements, `aria-invalid`/
  `aria-describedby` on field errors, `<dialog>` for confirmations and
  `prefers-reduced-motion` support.
- **API client.** `api.js` has a 10 s timeout with `AbortController`, a single
  network retry, an `ApiError` normalizing `status`, `message`, `requestId` and
  validation details, automatic CSRF, and a central expired-session handler.
- **Catalog behaviour.** Debounced search with cancellation, `aria-pressed` filters,
  server-side pagination, a page-size preference in `localStorage`, dashboard
  statistics, and print-based export instead of a PDF library. The admin panel
  paginates users and the global catalogue on the server, with formula-safe
  CSV/JSON export and transactional import.

The CSP debt described in earlier revisions is closed: `middleware/security.js`
declares only `'self'` (plus `data:` for images) and Swagger UI has its own
scoped policy, so the browser loads no CDN assets.

## 6. Testing: 385 cases plus 11 browser E2E tests

The suite uses `node:test` and `node:assert/strict`. There is no Jest, Vitest or
Supertest runner dependency for the unit layer; Supertest is used only as an HTTP
driver.

| Layer       | Location                    | Count | Database                 |
| ----------- | --------------------------- | ----: | ------------------------ |
| Unit        | `backend/test/unit/`        |   312 | None; fake pool          |
| HTTP        | `backend/test/http.test.js` |    11 | None; in-process Express |
| Integration | `backend/test/integration/` |    62 | Real PostgreSQL 16       |

`npm test` reports **385 tests: 323 passing and 62 skipped** when
`TEST_DATABASE_URL` is absent. The 323 passing cases are real assertions (312 unit
+ 11 HTTP); the three support files (`fakePool.js`, `cliente.js`, `db.js`) declare
no cases and the current runner does not count them. That distinction is documented
in `docs/PRUEBAS.md` precisely because a runner-version change can alter the
reported total without changing the real coverage. With `TEST_DATABASE_URL`
against PostgreSQL 16 the 62 integration cases run too, for 385 tests. The browser
suite adds **11 headless Edge tests** via `npm run test:e2e`; it stays outside
`npm test` because CI does not require Edge, and it is documented in `docs/E2E.md`.

### 6.1 Making the database optional

`test/helpers/fakePool.js` implements the subset of `pg` the services use. It
records every `{ sql, params }` call and lets a test queue results or install a
handler. That makes it possible to assert on the SQL itself:

- ownership predicates are present in `SELECT`, `UPDATE` and `DELETE`;
- `getBooks` emits a `COUNT(*)` query followed by the page query with the same
  values;
- a sort key outside the whitelist falls back to `updated_at`;
- a search for `100%` produces an escaped `ILIKE` parameter;
- errors from the pool propagate instead of being swallowed.

The HTTP layer uses `test/support/cliente.js`, a Supertest agent that keeps the
session cookie and fetches/attaches the CSRF token automatically. The same client
can target the in-process app or a separately started server, which is how the
security test exercises the real configuration in a child process.

Integration tests use `test/support/db.js`. It applies `database/database.sql` and
the incremental migration once per database, guarded by a SHA-256 fingerprint in
`integracion_esquema` and a PostgreSQL advisory lock so parallel test files do not
race on DDL. It also aligns `DATABASE_URL` with `TEST_DATABASE_URL` before the app
is imported. When the variable is missing, the suites skip with an actionable
message and the run stays green.

### 6.2 What the tests actually pin down

- **Validation:** 47 schema tests cover email format, weak passwords, the 0–5 rating,
  status/genre/role catalogues, length limits, page/limit coercion, sort/order
  whitelists, `scope`, export/import schemas, and Spanish error messages.
- **Services and controllers:** 68 tests cover bcrypt hashing, public projections
  that never include the password hash, pagination, escaped search, ownership,
  stats aggregation, transactional import, controller responses and error mapping,
  session regeneration, logout, audit events and error propagation.
- **Middleware and environment:** 24 tests cover 401/403/next behaviour of
  `requireAuth`/`requireAdmin` with live PostgreSQL revalidation, `validate` with
  body/query/params, query replacement, the production error handler, and
  configuration failures without leaking secrets.
- **Operational:** 10 tests cover `/api/ready` (200/503), `/api/metrics`
  authentication (including immediate rejection after a role downgrade) and
  content, and the OpenAPI contract between Express and the spec.
- **Schema sync:** 5 tests compare `docker/initdb/01-schema.sql` with
  `backend/database/database.sql` (tables, columns, constraints, indexes and the v3
  contract) without a database.
- **Security hardening:** 11 HTTP tests with a fake pool cover injection payloads
  in `sort`/`order`/`status`/`q`/`role`, mass assignment in registration and
  profile, prototype pollution, the 100 KB body cap and Helmet headers.
- **HTTP:** 10 tests cover health without a database, same-origin assets, rejection
  of private API access, early registration validation, strict CSP, Swagger CSP,
  export/import without a session and the dashboard/admin containers.
- **Integration:** 62 tests cover registration and login sessions, session-id
  regeneration, immediate role downgrade, account deletion, user column limits,
  cross-user 404s, CRUD, pagination, search and stats against a real PostgreSQL,
  local cover uploads, plus Helmet headers, CSRF, audit events and a 429 rate-limit
  case.

Coverage with `c8` puts `backend/services` at 97.9 % lines, `backend/schemas` at
99.9 % and `backend/controllers` at 95.7 %; the database-free run measured on
2026-11-30 (`fb7789d`) reaches 95.91 % lines (5,077/5,293), 88.36 % branches
(782/885) and 96.41 % functions (188/195). `npm run test:coverage` enforces blocking
thresholds (90 % lines/statements, 84 % branches, 90 % functions) and passes
**without** `TEST_DATABASE_URL`, matching the CI test job; a regression fails the
command instead of being a by-product of the report.

### 6.3 CI

The GitHub Actions pipeline runs lint, a Node 22/24 matrix with coverage, the
PostgreSQL integration suite and the Docker image build. CodeQL runs on pushes,
pull requests and a weekly schedule. The integration job is what keeps those 62
tests from silently rotting.

## 7. Trade-offs and lessons

1. **Layering pays for itself in tests, not in diagrams.** The fake pool and the
   controller/service split are what make 320 database-free assertions possible. A
   controller that ran SQL would have forced every test to boot PostgreSQL.
2. **Raw SQL is a design choice, not a shortcut.** Parameterized queries, whitelists
   and explicit ownership predicates are easier to audit than generated SQL. The
   price is manual mapping and no migration framework, which is acceptable at two
   tables and would not be at twenty.
3. **A 404 for someone else's resource is a security decision.** It costs an
   explanatory line in the docs and removes an enumeration channel.
4. **CSRF belongs in one client, not in every call site.** Centralizing the token
   fetch and retry in `api.js` and the Swagger interceptor keeps route handlers
   clean and makes the behaviour testable.
5. **Honest documentation is part of the deliverable.** The remaining debt list —
   in-memory limits and metrics, the Google account-linking caveat and no password
   recovery — is more useful than a polished claim that the system is finished.
   Resolved items (session hardening, CSP, the audit log and local cover uploads)
   are marked as resolved instead of silently disappearing.

## 8. If the project continued

The order follows risk, not novelty:

1. Verify the Google flow with real credentials and decide whether email-based
   account linking needs an explicit confirmation step.
2. Add a shared store for rate-limit counters and Prometheus metrics before running
   more than one replica.
3. Decide whether password recovery is a product requirement; it needs mail
   infrastructure that the current scope deliberately avoids. Local cover uploads
   are already implemented without external storage.

## 9. Reproducing the evidence

```bash
# From the repository root
cd backend
npm ci
npm test                     # 382 tests, 62 skipped without a database
npm run test:e2e             # 4 browser E2E tests (headless Edge)
npm run test:coverage        # c8 report with blocking thresholds
npm run lint
npm run format:check
```

```bash
# Integration, against a disposable PostgreSQL 16
docker run -d --name lib-it -e POSTGRES_PASSWORD=test \
  -e POSTGRES_DB=libreria_it -p 55433:5432 postgres:16-alpine
export TEST_DATABASE_URL='postgres://postgres:test@127.0.0.1:55433/libreria_it'
npm run test:integration
```

The product can be brought up with `docker compose up -d --build --wait` and
`docker compose exec app node database/seed.js`; Swagger UI is then at
`http://localhost:3000/api/docs`.

## 10. Key files

| Concern                                 | File                                                           |
| --------------------------------------- | -------------------------------------------------------------- |
| Composition root and middleware order   | `backend/app.js`                                               |
| Layered modules                         | `backend/routes/`, `backend/controllers/`, `backend/services/` |
| SQL utilities (escaping, pagination)    | `backend/services/sql.js`                                      |
| Security headers, CSP, parsers          | `backend/middleware/security.js`                               |
| CSRF (double submit, secret derivation) | `backend/middleware/csrf.js`                                   |
| Rate limits                             | `backend/middleware/rateLimit.js`                              |
| Logs and `requestId`                    | `backend/lib/logger.js`                                        |
| Session store                           | `backend/lib/sessionStore.js`                                  |
| Prometheus metrics                      | `backend/lib/metrics.js`                                       |
| Readiness and metrics routes            | `backend/routes/opsRoutes.js`                                  |
| Audit trail                             | `backend/services/auditService.js`                             |
| OpenAPI contract and Swagger UI         | `docs/openapi.yaml`, `backend/routes/docsRoutes.js`            |
| Schema and constraints                  | `backend/database/database.sql`                                |
| Design tokens and components            | `frontend/css/styles.css`, `frontend/js/ui.js`                 |
| API client                              | `frontend/js/api.js`                                           |
| Test harness                            | `backend/test/helpers/fakePool.js`, `backend/test/support/`    |
