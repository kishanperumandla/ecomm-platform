# Roadmap: bring this project up to the reference lifecycle

Written for: you (the owner), as a learning guide. **I do not write the code.** Every step says what to build, why it
exists, what breaks if you skip it, and how to check that it works. When you finish a step, paste your code and I will
review it.

Source documents: `docs/fullstack-implementation-plan.md` (the reference) and a scan of this repo as of branch
`error-handle-revamp` (commit `f1b683f`).

---

## 1. Decisions I made for you (change any of them and I will adjust the plan)

| Topic | Decision | Reason |
|---|---|---|
| Domain | E-commerce: `users`, `products`, `orders` (matches your DB name `ecomm_db`) | Your folders and tables already say this. The reference's users/orders maps onto it. |
| Module folders | Keep yours: `auth`, `user`, `products`, `orders` | You asked to stay strict with the current project. |
| File names | Keep your style, but fix typos and make the suffix consistent (see Stage 0) | `auth.respository.ts`, `envShema.ts` and `globalErrorHanlder.ts` are typos. A mix of `.controller`/`.controllers` and `.service`/`.services` makes imports error-prone. |
| Module system | Keep ESM (`"type": "module"`, imports end in `.js`) | The reference says CommonJS, but yours already works and Vitest and tsx handle ESM well. |
| Import style | Named imports only, never `import * as x`; function names are unique per layer (e.g. `findProducts` / `listProducts` / `listProductsHandler`) | Each file shows at the top exactly what it depends on, and the layer is clear from the name without a namespace prefix. |
| Error response shape | Keep **your flat shape** `{ code, message, details?, requestId }` | It is already implemented and tested by hand. The reference wraps it in `{ error: {...} }`. Yours adds `requestId`, which is better for support. The frontend `apiClient` will parse your shape. |
| Password library | Keep `bcrypt` | Reference uses `bcryptjs`. Same idea, yours is faster (native). |
| Migrations | Keep `db/migration/<table>/`, and use **timestamp versions** from now on | Explained in the gotcha in Stage 1. |
| Frontend | Create `web/` with the **feature-folder layout from day one** | Reference Phase 5 is a reorganisation of Phase 4. You have no frontend yet, so skip the detour. |
| Orders design | `orders` + `order_items` (one order, many products) | Real shops work this way. Your current `orders.product_id` allows one product per order and no quantity. |

---

## 2. Where you are today

### 2.1 Things you have that the reference does **not**. Keep them and make them part of the goal.

| Asset | File | Why it is valuable |
|---|---|---|
| Typed error kinds + factory (`AppError.conflict(...)`) | `middlewares/app-errors/app.errors.ts` | One vocabulary for every failure. Reference only says "a typed error class". |
| `kind -> HTTP status` table | `middlewares/error-handler/http-status.ts` | Status codes live in one place. |
| Global error handler that normalises Zod, AppError, body-parser and unknown errors | `middlewares/error-handler/globalErrorHanlder.ts` | Single JSON shape, correct log level per status, `headersSent` guard, 500s never leak internals. |
| Pino logger with env-driven level and secret redaction | `logger/logger.ts` | Passwords, cookies and pg `detail` (contains emails) never reach logs. |
| Request ID middleware (`pino-http`, accepts a safe incoming `X-Request-Id`) | `middlewares/http-logger/httpLogger.ts` | Reference lists this as Phase 6 step 3. You did it in advance. It is also what makes a future gateway work. |
| Process safety + graceful shutdown | `index.ts` | Reference Phase 2 item 6. Yours is thorough (force-exit timer, double-signal guard, `closeIdleConnections`). |
| Pool `error` listener | `db.ts` | Reference interview checklist item. Done. |
| Repository translates pg errors into `AppError` (`23505` + constraint name) | `user.repository.ts` | The right layer. Needs generalising (Stage 3). |
| JSON 404 for unknown routes | `app.ts` | Reference Phase 3 item. Done. |
| zod-validated env with fail-fast | `config/envShema.ts` | Done. |
| Strict TypeScript (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`) | `tsconfig.json` | Stricter than the reference. Keep it. |

**Goal additions (not in the reference, in your final plan):** an error-code catalogue document, error-handler tests,
log correlation across services, readiness that flips to 503 during shutdown, error reporting (Sentry) wired into the
global handler, and pg error mapping beyond "duplicate email".

### 2.2 Status against each reference phase

| Ref. phase | Status | What exists | What is missing |
|---|---|---|---|
| 0. Environment/repo | Mostly done | Git, branches, `.gitignore` (has `.env`, `dist`, `node_modules`) | No remote/PR workflow evidence, no `docs/` architecture note, `db/init/` missing |
| 1. Database | Partial | Flyway, 3 tables + 1 alter, `docs/flyway.md` | No DB-creation script, no seed, no hardening (indexes, CHECK, NOT NULL on FKs, timestamps, role), no `queries.sql`, orders model too thin |
| 2. API foundation | Mostly done | env validation, pool, app/index split, graceful shutdown, logger | `package.json` scripts (`build`, `start`, `typecheck`), `/health`, helmet, CORS (commented out), rate limit, cookie-parser, `trust proxy`, `.env.example` out of date |
| 3. Modules, auth, ownership | ~15% | Register endpoint (controller, service, repo create) | Login, JWT cookie, `requireAuth`, `/me`, logout, user routes/controllers, **all** products and orders code (files exist but are empty), pagination, ownership |
| 4. React app | 0% | | Entire `web/` |
| 5. Feature folders | 0% | | Built as part of Stage 9 |
| 6. Production readiness | ~15% | Request-ID logging | Tests, CI, transactions, Docker, OpenAPI, RBAC, E2E, a11y, Sentry, refresh tokens |
| 7. Microservices | 0% | | Only after everything above is stable |

### 2.3 Problems found in current code (fix these first, Stage 0)

1. **Real bug, response fields are `undefined`.** `user.schemas.ts` declares `UserRow` with `first_Name` / `last_Name`
   (capital N), but Postgres returns `first_name` / `last_name`. `toUser()` in `user.repository.ts` therefore returns
   `firstName: undefined`, and JSON drops them. TypeScript did not catch it because `pool.query<UserRow>` is a promise
   you made, not something checked at runtime.
2. **`id` type lies.** `UserRow.id` is `string`, but `SERIAL` is `INT4`, and `pg` returns a JS `number`. Same trap later:
   `NUMERIC` (prices) comes back as a **string** from `pg`. Decide how to handle it (Stage 3, step 4).
3. **Wrong generic in `auth.controllers.ts`.** `Request<RegisterInputBody>`: the first generic of Express `Request` is
   the route **params**, not the body. It compiles but means nothing.
4. **Empty files:** `auth.respository.ts`, all of `orders/*`, all of `products/*`, `user.controllers.ts`,
   `user.routes.ts`. Empty placeholders are fine; just know they are the to-do list.
5. **Typos / inconsistent names:** `respository`, `envShema`, `globalErrorHanlder`, `quryText` (variable), `.controllers`
   vs `.controller`, `.services` vs `.service`.
6. **Stub left in env file:** `export function getEnv() {}` does nothing; `SERVER_HOST` is read but never used.
   `JWT_TOKEN` is declared but never used and has no minimum length (a secret should be >= 32 characters).
7. **`package.json` has only `dev`.** No `build`, `start`, `typecheck`. Production would run `tsx`, which is a dev tool.
8. **`tsconfig.json`:** `declaration` and `declarationMap` are for libraries; an app does not need them.
9. **`app.ts`:** `cors` is imported but commented out, there is no body size limit set explicitly, no `helmet`, no rate
   limit, no `/health`.
10. **Migration gotcha, will bite you.** Your latest migration is `V20261114170854__...`. Flyway orders versions
    **numerically**, so `20261114170854` is bigger than any `V4`, `V5` you might add. A later `V4__...` would be treated
    as "out of order" and fail validation. Therefore: **every new migration from now on uses a timestamp version** (your
    `docs/flyway.md` command already does that). Never use `V4`.
11. **Schema is thin:** `orders.user_id` and `product_id` are nullable (an order with no user is possible), no quantity,
    no status, no timestamps, no indexes on FKs, no `CHECK` on price/stock, `products.is_available` is nullable.
12. **Error handler:** only pg `23505` is translated. FK violation (`23503`), check violation (`23514`), bad input
    syntax (`22P02`) and DB-down errors would all become a generic 500.

---

## 3. How each stage is written

Each step has: **Build** (what you write), **Why** (reason it exists), **If missing** (the failure), **Verify** (how you
prove it works). Do one branch per stage (name suggested), run `git` yourself, commit small. After each step, run the
**Verify**; do not move on if it fails.

Stage order (each depends on the earlier ones):

```
0 Cleanup  ->  1 Database  ->  2 API foundation  ->  3 Shared plumbing  ->  4 Auth + User
   ->  5 Products  ->  6 Orders  ->  7 Tests + CI  ->  8 Observability  ->  9 React web
   ->  10 Docker, OpenAPI, E2E, a11y  ->  11 Security hardening  ->  12 Microservices
```

---

## Stage 0. Cleanup and baseline (reference Phase 0, `chore/cleanup`)

**0.1 Fix the real bug.**
- Build: in `user.schemas.ts` change `first_Name`/`last_Name` to `first_name`/`last_name` in `UserRow`, and update
  `toUser()` in `user.repository.ts`. Change `id` to `number`.
- Why: the API response currently omits the user's names.
- If missing: every register response is silently incomplete.
- Verify: start the API, `POST /api/v1/auth` with a valid body, the response `user` now contains `firstName` and
  `lastName`.

**0.2 Rename files (use `git mv` so history follows).**
- Build: `auth.respository.ts -> auth.repository.ts` (or delete it; see Stage 4), `envShema.ts -> env.ts`,
  `globalErrorHanlder.ts -> globalErrorHandler.ts` (and the exported function), `.controllers.ts -> .controller.ts`,
  `order.services.ts -> order.service.ts`. Fix every import.
- Why: consistent names mean you never have to remember which module uses which spelling.
- If missing: future code copies the typos, and typos in file names are painful to rename once many files import them.
- Verify: `npx tsc --noEmit` has no errors; the server still starts.

**0.3 Make `package.json` real.**
- Build scripts: `dev` (exists), `build` = `tsc`, `start` = `node dist/index.js`, `typecheck` = `tsc --noEmit`.
  Remove `declaration` and `declarationMap` from `tsconfig.json`.
- Why: `tsx` compiles on the fly (slow, dev only). Production runs plain compiled JS.
- If missing: you cannot build a Docker image or run CI.
- Verify: `npm run build && npm start` serves the app from `dist/`.

**0.4 Clean `env.ts` and `.env.example`.**
- Build: delete the `getEnv` stub; remove or use `SERVER_HOST`; rename `JWT_TOKEN` to `JWT_SECRET` with `.min(32)`; add
  `NODE_ENV` (`development|test|production`, default `development`), `CORS_ORIGIN` (URL), `JWT_EXPIRES_IN` (default
  `15m`... see Stage 4), `LOG_LEVEL` is already there. Delete the commented block at the bottom of the file (it holds
  real-looking local values). Update `.env.example` to match **every** variable.
- Why: `.env.example` is the contract for the next person (and CI). The env schema is the single place config is read.
- If missing: a new machine fails with a cryptic error, or runs with a weak secret.
- Verify: remove one required var from `.env`, start the app, it must exit with the list of invalid fields.

**0.5 Write `docs/error-codes.md`** (new, yours alone).
- Build: a table of every `code` the API can return (`EMAIL_DUPLICATE`, `ROUTE_NOT_FOUND`, `INVALID_JSON`,
  `PAYLOAD_TOO_LARGE`, `BAD_REQUEST`, `INTERNAL_SERVER_ERROR`, ...) with HTTP status and meaning. You will add a row
  every time you introduce a code.
- Why: the frontend maps codes to user messages. The code list is the contract between API and web.
- If missing: frontend and backend disagree on code spellings and nobody notices until production.

---

## Stage 1. Database (reference Phase 1, `feat/db-hardening`)

Never edit V1, V2, V3 or the existing timestamp migration: Flyway stores checksums and fails if they change. (Because
this is a practice DB with no shared data you *could* drop and rebuild it, but build the habit of "add a new
migration".) All new files use `V<timestamp>__<what>.sql`.

**1.1 `db/init/00_create_database.sql` (outside Flyway).**
- Build: `CREATE DATABASE ecomm_db;` plus a header comment on how to run it with `psql`.
- Why: Flyway needs a database to connect to, so it cannot create its own.
- If missing: a new machine has no way to bootstrap (and Docker, Stage 10, needs this).
- Verify: `psql -l` lists `ecomm_db`.

**1.2 Users hardening migration.** Folder `db/migration/users/`.
- Build (one migration, one concern each; split if you like): `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`,
  `updated_at` the same, `role VARCHAR(20) NOT NULL DEFAULT 'customer'` with `CHECK (role IN ('customer','admin'))`,
  `CHECK (age > 0)`. Decide whether `age` is `NOT NULL` (your zod schema already requires it).
- Why: `role` is needed for RBAC. Timestamps answer "when did this happen" during debugging. Database `CHECK`s still
  protect data if the app has a bug.
- If missing: no admin concept; no audit trail; bad data can be written by any other client.
- Watch out: your repository checks the constraint name `users_email_key`. If you ever replace it with a
  `UNIQUE INDEX ON lower(email)`, the name changes and the `EMAIL_DUPLICATE` mapping silently stops working. Keep the
  existing constraint (zod already lowercases emails).
- Verify: `flyway validate` then `flyway migrate`; in `psql` `\d users`.

**1.3 Products hardening migration.** Folder `db/migration/products/`.
- Build: `price` `CHECK (price >= 0)`, `stock_quantity` `NOT NULL` with `CHECK (stock_quantity >= 0)`, `is_available`
  `NOT NULL`, timestamps, an index you will actually use (e.g. on `is_available`, or a text-search plan later).
- Why: a negative stock or price is always a bug; the constraint stops it at the last line of defence. `stock >= 0` is
  also what protects you from overselling in Stage 6.
- If missing: two concurrent orders can drive stock negative and nothing complains.

**1.4 Orders redesign migration.** Folder `db/migration/orders/`.
- Build: make `user_id` `NOT NULL`; add `status` (`CHECK` in a fixed list such as `pending, paid, shipped, cancelled`),
  timestamps; create `order_items` (`id`, `order_id` FK with `ON DELETE CASCADE`, `product_id` FK, `quantity`
  `CHECK (quantity > 0)`, `unit_price NUMERIC(10,2)` `CHECK (unit_price >= 0)`). Drop `orders.product_id` (move any data
  first if you have some). Keep `total_price` on `orders`, but treat it as a stored snapshot computed by the server.
- Why: `unit_price` is a **snapshot**: if a product price changes next month, old orders must keep what the customer
  paid. This is a very common interview question.
- If missing: history rewrites itself whenever you edit a price.
- Index: composite `(user_id, id)` on `orders` for "my orders" pages (this is the reference's `idx (user_id, id)`), and
  an index on `order_items(order_id)`. Postgres does **not** auto-index foreign key columns.

**1.5 Seed data (dev only).** `db/migration/seed/` or a separate `db/seed/` folder that Flyway does not run in prod.
- Build: a few products and one admin user. Use `ON CONFLICT DO NOTHING` so a re-run is safe. Generate the admin bcrypt
  hash from your own register flow rather than writing a plain password into SQL.
- Why: a fresh clone needs data to click through.
- If missing: every developer invents their own test data.

**1.6 `db/queries.sql`**: read-only exploration queries (joins, `GROUP BY`, `EXPLAIN ANALYZE` for the orders list).
Never put these in migrations. Run them again in Stage 8.

Done when: `flyway info` shows all migrations `Success`, and `flyway validate` passes.

---

## Stage 2. API foundation (reference Phase 2, `feat/api-foundation`)

Install: `helmet`, `express-rate-limit`, `cookie-parser`, `jsonwebtoken` and types `@types/cookie-parser`,
`@types/jsonwebtoken`.

**2.1 Health endpoint.**
- Build: `GET /health` (outside `/api/v1`) returning `{ status: "ok" }`. Add `GET /health/ready` that runs
  `SELECT 1` through the pool and returns 503 via `AppError.serviceUnavailable(...)` when the DB is down.
- Why: orchestrators (Docker, Kubernetes, a gateway) poll it to know whether to send traffic. *Liveness* = process is
  up; *readiness* = it can actually serve (DB reachable).
- If missing: a crashed DB connection keeps receiving traffic and every request returns 500.
- Verify: stop Postgres, `/health` is 200 and `/health/ready` is 503 with your JSON error shape.

**2.2 Security middleware in `app.ts`, in this order after `httpLogger`:** `helmet()`, `cors({ origin: env.CORS_ORIGIN,
credentials: true })`, `express.json({ limit: "100kb" })`, `cookieParser()`.
- Why each: helmet sets safe response headers; CORS with explicit origin and `credentials: true` is required for the
  cookie; a JSON size limit stops huge bodies (your handler already maps `entity.too.large` to 413); cookie-parser
  fills `req.cookies` for JWT reading.
- If missing: helmet gone = easier clickjacking/sniffing; `cors()` with no origin = browsers block your cookie;
  no limit = memory abuse.
- Also: `app.set("trust proxy", 1)` **only when behind a proxy** (gate on `NODE_ENV === "production"`).
  If missing behind a proxy, rate limiting sees one IP for everyone. If wrongly enabled without a proxy, a client can
  spoof `X-Forwarded-For` and dodge limits.
- Verify: `curl -i localhost:3003/health` shows the helmet headers.

**2.3 Rate limiting.** A general limiter on `/api/v1`, a much stricter one on login and register.
- Build: use `express-rate-limit`'s `handler` option to call `next(AppError.tooManyRequests("RATE_LIMITED", ...))`.
- Why: brute-forcing passwords and spamming sign-ups. Using your `AppError` keeps the same response shape (otherwise
  the library invents its own plain-text reply).
- If missing: unlimited password guessing.
- Verify: hit login 6 times fast, the 6th returns 429 with `code: "RATE_LIMITED"` and a `requestId`.

**2.4 Pool settings.** In `db.ts` set `max`, `idleTimeoutMillis`, `connectionTimeoutMillis` from env or constants.
- Why: by default a query waits forever if the pool is exhausted; a timeout turns that into an error you can map to 503.
- Also add the `hostname` import cleanup (it is imported and unused in `db.ts`).

**2.5 Add a `build` check to your routine:** `npm run typecheck && npm run build` before every PR.

---

## Stage 3. Shared plumbing (your own addition, `feat/shared-plumbing`)

These are small utilities that every module will use. Writing them once avoids three modules each inventing their own.

**3.1 Generalise the pg error mapper (`utils/errors.ts` or a new `utils/pgErrors.ts`).**
- Build: a function `mapPgError(err)` that, for a pg error, returns an `AppError` or `undefined`: `23505` -> conflict
  (code depends on constraint), `23503` -> bad request or conflict (FK missing: "product does not exist"), `23514` ->
  unprocessable (CHECK), `22P02` -> bad request (invalid text/number input), connection classes (`08*`, `57P01`,
  `ECONNREFUSED`) -> `serviceUnavailable`. Keep the rule you already follow: **repositories call it; the service never
  sees a pg error**. Keep `cause` on every AppError.
- Why: Stage 0 problem 12. Without it these all become "500 Something went wrong".
- If missing: a duplicate product name shows as a server error.
- Verify: a unit test for each SQLSTATE (you will write it properly in Stage 7).

**3.2 `validate` middleware (`middlewares/validate/validate.ts`).**
- Build: takes `{ body?, params?, query? }` zod schemas, parses, and on success stores results on `res.locals.validated`
  (or `req.validated` via a type declaration). On failure it just throws the `ZodError`; your global handler already
  formats it.
- **Express 5 detail:** `req.query` is a read-only getter, you cannot assign to it. That is why parsed values go on
  `res.locals`.
- Why: today the controller calls `schema.parse(req.body)` itself. Moving it to routes means controllers contain no
  validation and routes document what each endpoint accepts.
- If missing: every controller repeats parse logic; forgetting it in one route is an unvalidated endpoint.

**3.3 Pagination helper.**
- Build: a zod schema `limit` (default 20, max 100) and `offset` (default 0), and a type for the response
  `{ data, total, limit, offset }`.
- Why: the reference's list shape. A max limit stops `?limit=1000000`.

**3.4 Row-to-DTO mapping rule (write it down, apply it everywhere).**
- Rule: repositories receive and return **camelCase domain types**; the `snake_case` row type never leaves the
  repository file. Decide for `NUMERIC`: either `SELECT price::float8` (simple, fine for learning) or keep strings and
  convert in `toProduct()` (money should never be float in real systems; mention in your notes why).
- Why: Stage 0 bug 1 and 2 were both caused by a row type leaking and drifting.

**3.5 `asyncHandler` is NOT needed** because Express 5 forwards rejected promises. Add one line in your notes so you can
explain why (interview question).

---

## Stage 4. Auth and user modules (reference Phase 3, `feat/auth`)

Target routes (all under `/api/v1`):

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/auth/register` | public | create account (today it is `POST /auth`; rename the route mount so the verb-path reads clearly) |
| POST | `/auth/login` | public | verify credentials, set cookie |
| POST | `/auth/logout` | any | clear cookie |
| GET | `/auth/me` | required | current user |
| GET | `/users/:id` | admin | read a user (optional) |

**4.1 Move user persistence to where it belongs.** The `user` module owns users; `auth` owns credentials/tokens.
- Build in `user.repository.ts`: `createUser` (exists), `findUserByEmail(email)` (returns the password hash too; used **only**
  by login), `findUserById(id)` (never returns the hash). Two separate return types: `User` (public) and `UserWithHash`.
- Why: if `findUserById` could return the hash, one careless `res.json(user)` leaks it.
- Delete the empty `auth.respository.ts`: auth has no tables of its own at this stage. Fewer empty files, fewer lies.

**4.2 Login service.**
- Build in `auth.service.ts`: find by email; if missing **still** run a bcrypt compare against a dummy hash; if the
  compare fails throw `AppError.unAuthorised("INVALID_CREDENTIALS", "Invalid email or password")` (same message for both
  cases).
- Why: different messages ("no such email" vs "wrong password") let attackers list registered emails; the dummy compare
  equalises response time.
- If missing: user enumeration.
- Verify: wrong email and wrong password give byte-identical responses.

**4.3 JWT.**
- Build (`auth/token.ts`): `signToken({ sub, role })` and `verifyToken(token)` with `env.JWT_SECRET`, short expiry
  (start with 15m; refresh tokens come in Stage 11, or use 1d for now and note the trade-off). `verifyToken` failures
  become `AppError.unAuthorised("INVALID_TOKEN")`. Never put the password hash or email in the payload.
- Why: a token is readable by anyone holding it (it is signed, not encrypted).
- If missing a short expiry: a stolen token works for months.

**4.4 Cookie.**
- Build in the login controller: `res.cookie("token", jwt, { httpOnly: true, secure: env.NODE_ENV === "production",
  sameSite: "lax", maxAge })`. Logout calls `res.clearCookie` with the **same options**.
- Why each flag: `httpOnly` = JavaScript cannot read it (XSS cannot steal it); `secure` = only sent over HTTPS;
  `sameSite: "lax"` = not sent on cross-site POSTs (CSRF defence). Reference interview checklist: be able to explain all
  three and what CSRF is.
- If `clearCookie` options differ from `cookie` options, the browser keeps the old cookie and "logout" does nothing.

**4.5 `requireAuth` middleware (`middlewares/auth/requireAuth.ts`).**
- Build: read `req.cookies.token`, verify, attach `req.user = { id, role }` (extend the Express `Request` type through a
  `declaration` file), else `next(AppError.unAuthorised("NOT_AUTHENTICATED", ...))`.
- Why: single gate for every protected route.
- Also: `requireRole("admin")` returning `AppError.forbidden("FORBIDDEN", ...)`. 401 = who are you; 403 = I know who
  you are, no.
- Verify: protected route with no cookie is 401 with the standard JSON.

**4.6 `/auth/me`, `/auth/logout`, routes and controllers** wired with the `validate` middleware. Login/register routes
use the strict rate limiter.
- Note: change `registerInputSchema`'s `age` from plain `z.number()`; if the form sends a string, decide between
  `z.coerce.number()` here (server leniency) or `valueAsNumber` in the form (reference approach). Prefer the form
  converting; keep the server strict.
- Password rules: `min(3)` is practice-only. Make it at least 8, and note in a comment that it is a deliberate choice.

**4.7 Log hygiene check.** After login attempts, grep your log output for the password and the cookie. Your redaction
rules already cover `req.headers.cookie` and `*.password`; confirm it with a real request.

Done when: register -> login -> `/me` -> logout works from `curl -c/-b` cookie jars, and each failure case returns the
standard error shape with a `requestId`.

---

## Stage 5. Products module (`feat/products`)

Routes: `GET /products` (public, list + filters + paging), `GET /products/:id` (public), `POST /products` (admin),
`PATCH /products/:id` (admin), `DELETE /products/:id` (admin).

**5.1 Schemas** (`product.schemas.ts`): create (name 1-100, description max 300, price non-negative with 2 decimals,
stock integer >= 0), patch (every field optional, **at least one** present via `.refine`), params (`id` as
`z.coerce.number().int().positive()`), query (`limit`, `offset`, optional `q` text search, optional `isAvailable`).
- Why: zod is the edge validator. The DB `CHECK`s are the safety net; both should agree.

**5.2 Repository:** `findProducts(filters)` returning rows + a separate `COUNT(*)` for `total`; `findAvailableProductById`; `insertProduct`; `updateProductById`
(build the `SET` clause dynamically but **only from a whitelist of known columns**, with `$n` placeholders);
`deleteProductById`.
- Why parameterised: string concatenation is SQL injection. Why whitelist: a dynamic `SET` built from request keys lets
  a client update columns you never intended.
- `ILIKE` with `%` + user text: escape `%` and `_` or accept the limitation and note it.
- Map pg errors through `mapPgError` (3.1).

**5.3 Service:** business rules, e.g. "cannot delete a product that appears in orders" (FK violation `23503` -> a clear
`PRODUCT_IN_USE` conflict, or switch delete to **soft delete** by setting `is_available = false`; soft delete is the
common production choice, and it keeps order history intact).
- Not found: `AppError.notFound("PRODUCT_NOT_FOUND", ...)`. Add to `docs/error-codes.md`.

**5.4 Controller + routes.** Controller only reads `res.locals.validated`, calls the service, returns the response
(`201` for create, `204` for delete, list shape `{ data, total, limit, offset }`).

**5.5 Verify** with `curl`: admin cookie can create, customer cookie gets 403, anonymous can list, `?limit=500` is
rejected with 400 and field details.

**5.6 Product images (done, 2026-12-09).** Admin uploads JPEG/PNG/WebP images with real AWS S3 (private bucket, presigned POST,
direct browser-to-S3 upload) and they are served through CloudFront. Three admin requests: `POST /products/:id/images/upload-url`,
`POST /products/:id/images/:imageId/confirm` (checks the file exists and its first bytes are a real image), `DELETE
/products/:id/images/:imageId`. The table `product_images` stores the object key, not the bytes. Product responses include
`images: [{ id, url, position, contentType }]`. Full design, flow and known gaps (cleanup job for `pending` rows, no resizing):
`docs/media-storage.md`. New error codes: see `docs/error-codes.md`.

---

## Stage 6. Orders module (`feat/orders`)

This is the module that teaches the most: transactions, ownership, server-side pricing.

Routes (all require auth): `POST /orders`, `GET /orders` (mine, with filters and paging), `GET /orders/:id`,
`PATCH /orders/:id` (cancel only), `DELETE` optional (prefer cancel).

**Status (2026-12-12): 6.1 to 6.5 are done.** (6.5 idempotency: see `docs/orders.md`.) Differences from the plan below: cancel is
`POST /orders/:id/cancel` (an action, no body) instead of `PATCH`; duplicate products in one order are rejected by zod instead of
merged; the list filters by `status` only (no date range). Full description: `docs/orders.md`.

**6.1 Create order = one transaction.**
- Build in `order.repository.ts` (or a `withTransaction(fn)` helper in `db.ts`): `const client = await pool.connect()`,
  `BEGIN`, insert order, for each item **read the current price from `products`**, check availability, decrement stock
  with `UPDATE products SET stock_quantity = stock_quantity - $1 WHERE id = $2 AND stock_quantity >= $1 AND
  is_available RETURNING ...`, insert `order_items` with the snapshot `unit_price`, update `orders.total_price`,
  `COMMIT`. In `catch`: `ROLLBACK` then rethrow. In `finally`: `client.release()`.
- Why a transaction: either the whole order exists or none of it does. Why `UPDATE ... WHERE stock >= $1`: the check and
  the decrement are **one atomic statement**, so two simultaneous buyers cannot both take the last item (a
  "read then write" in two statements is a race condition).
- If `release()` is missing: the pool leaks a connection each failure, and after `max` requests everything hangs.
- If `ROLLBACK` is missing: the connection returns to the pool with a half-open transaction.
- Never trust a client-sent price or total. The request body carries `productId` and `quantity` only.
- If the UPDATE affects 0 rows, throw `AppError.unprocessable("INSUFFICIENT_STOCK", ...)` with `details` naming the
  product.
- Verify: order two items where the second is out of stock; confirm in `psql` that the order row **and** the first
  item's stock change were rolled back. This is the reference's "show a rollback" done-check.

**6.2 Ownership in SQL.**
- Build: every read/update query includes `WHERE id = $1 AND user_id = $2`, and the `user_id` comes from `req.user`, never
  from the body or URL.
- Another user's order: `AppError.notFound("ORDER_NOT_FOUND")` (404, not 403, so ids are not revealed).
- Why: a forgotten `if` in a controller cannot leak data when the SQL itself refuses.
- Verify: log in as user A, request user B's order id, get 404. This test becomes the most important test in Stage 7.

**6.3 List with filters and paging.** Filter by `status`, date range; `ORDER BY id DESC`; `LIMIT/OFFSET`; separate count
query. Be ready to explain offset vs cursor pagination (interview checklist) and why `(user_id, id)` index fits this
query.

**6.4 Cancel flow.** `PATCH` that only allows status transitions you define (`pending -> cancelled`) and **restores
stock** inside a transaction. Illegal transitions: `ORDER_INVALID_STATE` (422).

**6.5 Idempotency (optional but real-world).** Accept an `Idempotency-Key` header on `POST /orders`, store it with a
unique constraint on `(user_id, key)`. Why: a double-click or a network retry must not create two orders.

---

## Stage 7. Backend tests and CI (reference Phase 6 steps 1-2, `feat/tests-ci`)

Install: `vitest`, `supertest`, `@types/supertest`.

**7.1 Test environment.**
- Build: a separate database `ecomm_db_test` migrated with Flyway; a `.env.test` (or Vitest `test.env`/`setupFiles`) that
  sets every required variable.
- **Important:** `env.ts` calls `process.exit(1)` at import time when config is invalid, so env vars must exist **before**
  any test file imports `app`. A Vitest `setupFiles` entry that loads `.env.test` solves it.
- Good news: your `app.ts` / `index.ts` split means Supertest can import `app` without opening a port.

**7.2 What to test, in order of value:**
1. **Ownership:** user A cannot read, patch or cancel user B's order (expect 404). Then break the `AND user_id = $2` on
   purpose and watch it fail. This is the reference's done-check.
2. **Error handler (unit tests, no DB):** feed `ZodError`, `AppError`, a body-parser-shaped error, a plain `Error`; assert
   status, `code`, that 500 bodies hide internals, that `requestId` is present, and the log level chosen.
3. **Auth:** register duplicate email -> 409 `EMAIL_DUPLICATE`; wrong password == unknown email; protected route without
   cookie -> 401; customer on admin route -> 403.
4. **Validation:** missing fields, bad JSON (`INVALID_JSON`), oversized body (413).
5. **pg mapper:** one test per SQLSTATE.
6. **Transactions:** the rollback scenario from 6.1.
- Isolation: wrap each test in a transaction you roll back, or truncate tables in `beforeEach`. Without isolation, tests
  pass or fail depending on run order.
- Scripts: `test` (`vitest run`), `test:watch`.

**7.3 GitHub Actions** (`.github/workflows/api.yml`): on every PR, checkout, Node setup with cache, a `postgres` service
container, install Flyway (or run migrations with the Flyway Docker image), `npm ci`, `typecheck`, `test`, `build`.
- Why: tests only protect you when something always runs them.
- Verify: open a PR, see a green or red check. Turn on branch protection so red blocks merging.

**7.4 Add `oxlint`/ESLint and Prettier** with `lint` and `format` scripts and run them in CI. Learn at least basic
ESLint config, job posts name it.

---

## Stage 8. Observability upgrades (reference Phase 6 steps 3-4, `feat/observability`)

You already have Pino + request id. Extend it.

**8.1 Dev-friendly logs.** Add `pino-pretty` as a dev dependency and use it only when `NODE_ENV=development` (via the
`dev` script pipe or a transport). JSON stays in production. Why: humans read pretty output, machines read JSON.

**8.2 User id in every log line.** After `requireAuth`, set `req.log = req.log.child({ userId })`. Why: "what did
user 42 do before the error?" becomes a one-line search. Never log emails (your redaction already treats them as PII).

**8.3 Log levels policy** (write it in the repo, enforce in review): `error` = we must look at this (5xx);
`warn` = suspicious or client auth problems (401, 429); `info` = normal events; `debug` = developer detail, off in
production. Your `levelFor` function already encodes most of it.

**8.4 Readiness during shutdown.** In `index.ts`, set a flag when shutdown starts so `/health/ready` returns 503 for
the drain period. Why: load balancers stop sending new requests before the process closes; without it, requests arrive
at a server that is about to exit.

**8.5 Slow-query logging.** Wrap query execution in the repository helper to log duration; warn above a threshold.
Then run `EXPLAIN ANALYZE` on the orders list and confirm the `(user_id, id)` index is used (reference done-check).
Record the before/after in `docs/`.

**8.6 Sentry hook (preview, finish in Stage 11).** Where your handler logs at `error` level, that is the one place to
report to Sentry. Design it now: one call site, not scattered.

---

## Stage 9. React web app (reference Phases 4 and 5, `feat/web-*`)

Create `web/` with Vite (react-ts) and install the packages from reference Phase 4. Use feature folders from the start:

```
web/src/
  app/        App.tsx, NotFound.tsx, queryClient.ts, providers/
  features/
    auth/       api/, context/, hooks/, pages/, schemas/, queryKeys.ts, clearCachedUserData.ts
    products/   api/, components/, hooks/, pages/, schemas/, queryKeys.ts
    orders/     api/, components/, hooks/, pages/, schemas/, queryKeys.ts
  layouts/    AuthenticatedLayout, UnAuthenticatedLayout, Header
  shared/     components/ (ui/, ErrorBoundary), lib/ (apiClient, apiError, env, format, formErrors, errorMessages)
  store/      Redux slice (UI-only state)
  styles/     Sass 7-1
  main.tsx
```

Sub-steps (each its own PR):

**9.1 Scaffold + Vite proxy.** `/api` -> `http://localhost:3003` (your port, not the reference's 3000). Why: one origin,
so the cookie works in dev without CORS trouble, and the same `/api/v1` path works behind a gateway later.

**9.2 `apiClient` + `ApiError`.** One `fetch` wrapper with `credentials: "include"`, JSON parsing, and an `ApiError`
class parsed from **your flat shape** (`code`, `message`, `details`, `requestId`). Keep `requestId` on the error and show
it in the full-page error state ("quote this id to support"). That makes your backend logging pay off for users.
- `errorMessages.ts`: map `code` -> friendly text, driven by `docs/error-codes.md`.

**9.3 Routing.** Classic `<BrowserRouter><Routes><Route>` JSX, default-exported pages, `React.lazy` + `Suspense`,
`AuthenticatedLayout` / `UnAuthenticatedLayout` as guards.

**9.4 Server state.** TanStack Query: central `queryClient`, `queryKeys.ts` per feature, hooks (`useProducts`, `useOrders`,
`useCreateOrder`) whose mutations invalidate related keys.

**9.5 Auth state.** `AuthProvider` context wrapping a `me` query. On logout call `clearCachedUserData` using
`queryClient.removeQueries`, **never** `queryClient.clear()` (it wipes unrelated cache and breaks active observers).

**9.6 Forms.** React Hook Form + zod resolver, `valueAsNumber` for numeric inputs, `formErrors.ts` to map your
`details: [{ field, message }]` array (that is exactly what your handler already sends for validation errors, and
`EMAIL_DUPLICATE` already sends `details: [{ field: "email" }]`) back onto form fields.

**9.7 Feedback UI.** `sonner` toasts for transient results, `ErrorState` for page failures, `ErrorBoundary` at the root,
`ConfirmDialog` for destructive actions (cancel order). Be able to say when to use toast vs full-page error.

**9.8 Screens:** register, login, product list (public), product detail, cart/checkout (client state only; the order
POST is the only server write), my orders, order detail, admin product management.

**9.9 Redux Toolkit** for UI-only state (cart drawer, menu). Server data never goes in Redux. Be ready to justify or
remove it.

**9.10 Styling:** Sass 7-1, scripts `dev`, `build`, `typecheck`, `lint`, `format`, `test`, `test:watch`. Component tests
with Vitest + Testing Library next to the code; know `render`, `screen`, `getBy` vs `findBy`.

---

## Stage 10. Docker, OpenAPI, E2E, accessibility (reference Phase 6 steps 5-8)

**10.1 Docker.** `api/Dockerfile` (multi-stage: build with dev deps, run with prod deps + `dist/`), `web/Dockerfile`,
`docker-compose.yml` with `postgres`, a `flyway` service (runs migrations then exits), `api`, `web`. Use the readiness
endpoint as the healthcheck and `depends_on: condition: service_healthy`.
- Why: a fresh clone runs with one command. Your graceful shutdown (SIGTERM handler) is exactly what `docker stop` needs.
  The Docker `CMD` must be `node dist/index.js` directly (not through `npm start`), otherwise the signal never reaches
  your process.

**10.2 OpenAPI.** Describe the routes, including **your error shape** and each module's error codes. Prefer generating
from the zod schemas (so docs cannot drift). Done when Swagger UI renders and a request made from it works.

**10.3 RBAC.** You introduced `role` in Stage 1 and `requireRole` in Stage 4; here you audit every route: public,
customer, admin. Write the matrix into `docs/` and test it (admin vs customer behave differently).

**10.4 MSW then Playwright.** MSW mocks the API in component tests. One Playwright test: register/login -> add product
to cart -> place order -> see it in my orders -> logout.

**10.5 Accessibility pass.** `axe` checks, keyboard-only navigation, labels, focus after route change, WCAG 2.2 basics.

---

## Stage 11. Security hardening (reference Phase 6 step 9)

- **Sentry** (API + web) at the single call site designed in 8.6; send `requestId` as a tag.
- **Refresh tokens + revocation:** short access token (15m) + longer refresh token stored hashed in a `refresh_tokens`
  table, rotated on use; logout deletes it. Know the trade-off: JWT is fast and stateless but cannot be revoked
  without server state.
- **Be able to answer:** what happens when a token is stolen? (access token lives <= 15 min; refresh token rotation
  detects reuse; logout/revocation kills it.)
- **CSRF:** `sameSite: "lax"` handles most cases; know when you would add a CSRF token (cross-site embedding,
  `sameSite: "none"`).
- **Secrets:** never commit `.env`; use the platform's secret store in deployment; rotate `JWT_SECRET` plan.
- **`npm audit`** in CI; Dependabot; `helmet` CSP tuned for the web app.
- Extras from the reference worth doing after: Husky + lint-staged, bundle-size and Lighthouse checks, Testcontainers.

---

## Stage 12. Split into services (reference Phase 7, only when Stages 1-11 are stable)

Proposed split from your modules:

| Service | Owns | Notes |
|---|---|---|
| `auth-service` | `auth` + `user` modules, `users` table | issues the JWT |
| `catalog-service` | `products` module, `products` table | read-heavy, public |
| `orders-service` | `orders` module, `orders` + `order_items` | needs product price/stock |

Hard design question to solve **before** moving code: orders currently decrement product stock inside one DB
transaction. Once `products` belongs to another service, that transaction cannot span both. Options: orders-service
calls catalog-service to reserve stock (needs compensation on failure), or keep `orders` and `products` in one service
(simpler, probably correct for a shop this size). Being able to explain this trade-off is the point of the exercise;
write your choice in `docs/`.

Other steps: an API gateway (nginx/Traefik/small Express proxy) routing `/api/v1/auth/*`, `/products/*`, `/orders/*`;
the gateway terminates CORS and rate limiting and **creates the request id** (your `httpLogger` already honours an
incoming `X-Request-Id`, so one request is traceable across every service log); each service keeps its own
`AppError`-shaped responses, ideally from a shared package; services verify the JWT with the shared secret or a public
key; per-service CI and health checks; the frontend does not change (that was the point of `/api/v1`).

Know but do not adopt yet: Redis, queues (RabbitMQ/BullMQ), Kafka, CQRS, distributed transactions, Kubernetes. One
sentence each on what it solves and why you do not need it yet.

---

## 4. Suggested branch and PR list

| # | Branch | Stage |
|---|---|---|
| 1 | `chore/cleanup` | 0 |
| 2 | `feat/db-hardening` | 1 |
| 3 | `feat/api-foundation` | 2 |
| 4 | `feat/shared-plumbing` | 3 |
| 5 | `feat/auth` | 4 |
| 6 | `feat/products` | 5 |
| 7 | `feat/orders` | 6 |
| 8 | `feat/tests-ci` | 7 |
| 9 | `feat/observability` | 8 |
| 10-14 | `feat/web-*` | 9 |
| 15 | `feat/docker` , `feat/openapi`, `feat/e2e` | 10 |
| 16 | `feat/security` | 11 |
| 17 | `feat/services-split` | 12 |

Your current branch `error-handle-revamp` is effectively Stages 2-3 of the **old** work (errors, logger, shutdown).
Merge it into `main` first (after Stage 0 fixes), then branch from `main`.

## 5. Interview checklist: which stage lets you answer which question

| Question (from the reference) | You can answer after |
|---|---|
| Walk one request end to end | Stage 4 (add Stage 9 for the browser part) |
| `httpOnly`, `secure`, `sameSite`, CSRF | 4.4, 11 |
| JWT vs sessions, revocation | 4.3, 11 |
| Why validate on the server too | 3.2, 9.6 |
| What stops user A reading user B's order | 6.2, 7.2 |
| Why migrations are never edited | Stage 1 |
| Why a pool, what the `error` listener prevents | Already done in `db.ts`; re-read it |
| Offset vs cursor, composite index with `EXPLAIN ANALYZE` | 6.3, 8.5 |
| What CI does | 7.3 |
| Why Docker | 10.1 |
| Toast vs full-page error | 9.7 |
| **Extra from your project:** why one global error handler, why log only at one place, why redact | Already built; write a 1-page explanation in `docs/` |

---

## 6. How we work from here

1. Start with **Stage 0**. Do it, then paste what you wrote (or tell me the branch) and I review line by line.
2. If you want any step broken down further, for example Stage 6.1 transaction code, tell me the step number and I will
   expand it into a finer-grained walkthrough (still without writing the code for you).
3. Keep notes in `docs/` as you go; they double as interview preparation.
