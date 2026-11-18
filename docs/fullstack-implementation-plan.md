# Full-Stack Implementation Plan (PostgreSQL + Node/TypeScript API + React)

A phase-by-phase plan for building a full-stack app the same way this repo was built. Follow the phases in order.
Each phase says what to build, which tools and conventions to use, and why. Hand this file to another project that
uses the same stack.

**Stack:** PostgreSQL 18 + Flyway 13 (migrations) · Node + Express 5 + TypeScript (`pg`, plain SQL, zod) ·
React 19 + Vite + TypeScript (TanStack Query, React Hook Form, zod, React Router, Redux Toolkit for UI state only) ·
Sass (7-1 structure) · Vitest + Testing Library.

**Target shape:** one repo with `db/`, `api/`, `web/`, `docs/`. A modular monolith API first, then split into services
behind an API gateway. The browser only ever calls `/api/v1/...`. React never touches the database.

---

## Phase 0. Environment and repo setup

1. Install PostgreSQL (Homebrew on macOS), Node, npm, Flyway, DBeaver (or another DB GUI), `psql`.
2. Create a git repo with a remote. Work on **one branch per change** and merge through numbered PRs. Never commit
   straight to `main`.
3. Verify the toolchain before writing code: `git branch`, `node -v`, `npm -v`, `pg_isready`, `flyway -v`.
4. Add a `.gitignore` early: `node_modules`, `dist`, `.env`, `.DS_Store`, build output.
5. Folder layout:
   ```
   db/    init/, sql/, flyway.conf, queries.sql
   api/   src/, package.json, tsconfig.json, .env
   web/   src/, vite config, package.json
   docs/  architecture and planning notes
   ```

**Why:** a clean branch-per-change history makes each step reviewable and reversible. A missing `.gitignore` is how
secrets and `node_modules` end up in the repo.

---

## Phase 1. Database with versioned migrations

1. Create the database by hand, **outside Flyway** (`db/init/00_create_database.sql`). Flyway needs a database to
   connect to, so it cannot create its own.
2. Configure Flyway in `db/flyway.conf` (URL, user, locations pointing at `db/sql`). Run Flyway from `db/`.
3. Migrations, one concern each, never edited after they are applied (Flyway stores checksums and fails if they change):
   - `V1__create_users.sql`: `users` table, primary key, unique lower-cased email.
   - `V2__seed_users.sql`: seed rows, written so a re-run is safe (`ON CONFLICT`).
   - `V3__create_orders.sql`: `orders` table with a foreign key to `users`.
   - `V4__auth_hardening.sql`: bcrypt re-hash of any plain-text seed passwords (via `pgcrypto`), `NOT NULL`
     constraints, `CHECK` constraints (quantity and price positive), and a composite index on `orders (user_id, id)`.
4. Keep read-only exploration queries in `db/queries.sql`. Never mix them into migrations.
5. Commands to know: `flyway info`, `flyway migrate`, `flyway validate`.

**Why:** migrations make schema changes repeatable on every machine and environment. Rules in the database (foreign
keys, `CHECK`, unique) still protect the data when the app has a bug or another client writes to it. Passwords must be
hashed from the start; plain-text seed passwords are practice-only and must be re-hashed before anything real.

---

## Phase 2. API foundation (single Express service)

1. Scaffold `api/` with `npm init`, then install: `express`, `pg`, `dotenv`, `cors`, `zod`, `bcryptjs`,
   `cookie-parser`, `jsonwebtoken`, `helmet`, `express-rate-limit`. Dev: `typescript`, `tsx`, and the `@types/*`
   packages.
2. `tsconfig.json`: CommonJS output, `module: nodenext`, strict mode.
3. Scripts: `dev` (`tsx watch src/index.ts`), `build` (`tsc`), `start` (`node dist/index.js`), `typecheck`
   (`tsc --noEmit`).
4. Configuration: `.env` (git-ignored) plus `src/config/env.ts` that **validates env vars with zod at startup** and
   exits if any are missing.
5. `src/db.ts`: one `pg` **Pool** shared by the whole app, with an `error` listener on the pool. Always use
   **parameterized queries** (`$1, $2`), never string concatenation.
6. `src/app.ts` builds the Express app; `src/index.ts` starts it and handles **graceful shutdown** (stop accepting
   requests, finish in-flight ones, close the pool, then exit).
7. First endpoint: `GET /health`.
8. Start with simple routes (users list/get/create, orders create/list) to prove the DB connection, then replace them
   with the modular structure in Phase 3.

**Why:** a pool avoids opening a connection per request, which collapses under load. Parameterized queries are the
defence against SQL injection. Failing at startup on bad config is better than failing at the first request. Graceful
shutdown prevents dropped requests during deploys.

---

## Phase 3. Feature modules, auth and ownership

Restructure the API into feature modules under `api/src/modules/{auth,users,orders}`. Each module has the same files:

| File | Responsibility |
|---|---|
| `*.routes.ts` | URL + HTTP method wiring and middleware order |
| `*.controller.ts` | Read the request, call the service, shape the response. No SQL and no business rules. |
| `*.service.ts` | Business rules |
| `*.repository.ts` | All SQL for that module |
| `*.schemas.ts` | zod schemas validating body, params and query |

Conventions to apply everywhere:

- **Prefix** all routes with `/api/v1` so a future version or a gateway has a stable contract.
- **Auth:** register and login hash with bcrypt; login issues a JWT stored in an **httpOnly cookie** (`secure` in
  production, `sameSite: "lax"`). A `requireAuth` middleware verifies the cookie and attaches the user to the request.
  Add `GET /auth/me` and logout (clears the cookie).
- **Ownership:** orders are scoped to the logged-in user in the repository query (`WHERE user_id = $1`). Fetching or
  changing someone else's order returns 404, not 403, so IDs are not revealed.
- **Orders API:** create, list with filters and paging, get by id, PATCH, DELETE.
- **Response shapes:** lists return `{ data, total, limit, offset }`; JSON uses camelCase.
- **Error shape for every failure:** `{ error: { code, message, details } }`. Provide a typed error class
  (`lib/errors.ts`), a Postgres error-code mapper (`lib/pgErrors.ts`, e.g. unique violation to 409), a JSON 404 for
  unknown routes, and one central `middleware/errorHandler.ts`.
- **Security middleware:** `helmet`, `cors` (explicit origin and `credentials: true`), `express-rate-limit` (stricter
  on login/register), `trust proxy` when behind a proxy.
- **Validation:** zod on every input at the edge. Frontend validation is a convenience, never security.

**Why:** separating routes, controllers, services and repositories keeps each file small and testable, and it is the
boundary that later becomes a service split. One error shape means the frontend has a single error path. Ownership in
the SQL means a forgotten `if` in a controller cannot leak data.

---

## Phase 4. React web app

1. Scaffold `web/` with Vite (react-ts). Install: `react-router`, `@tanstack/react-query`, `react-hook-form`,
   `@hookform/resolvers`, `zod`, `@reduxjs/toolkit`, `react-redux`, `sonner`, `sass`. Dev: `vitest`, `jsdom`,
   `@testing-library/react`, `@testing-library/user-event`, `@testing-library/jest-dom`, `oxlint`, `prettier`,
   `@tanstack/react-query-devtools`.
2. **Vite dev proxy:** `/api` to the API port (3000). The browser sees a single origin, so cookies work without CORS
   pain in development, and the same `/api/v1` path works behind a gateway later.
3. **API client** (`shared/lib/apiClient.ts`): one `fetch` wrapper with `credentials: "include"`, JSON handling and a
   typed `ApiError` parsed from the backend error shape. Map error codes to friendly messages in one file.
4. **Routing:** use the classic JSX style, `main.tsx` (providers) + `App.tsx` with
   `<BrowserRouter><Routes><Route>`. Pages are default-exported and loaded with `React.lazy` + `Suspense`
   (code-splitting). Route guards live in `AuthenticatedLayout` and `UnAuthenticatedLayout`. Do not use an
   object-config router.
5. **Server state:** TanStack Query. Central `queryClient`, query keys in `queryKeys.ts` per feature, hooks like
   `useOrders` wrapping queries and mutations that invalidate related keys.
6. **Auth state:** an `AuthProvider` context wrapping a TanStack Query `me` query.
7. **Client/UI state:** Redux Toolkit for UI-only state (e.g. a menu toggle). Kept deliberately as a learning exercise;
   server data never goes in Redux.
8. **Forms:** React Hook Form + zod resolver, with `valueAsNumber` for numeric inputs. Map server field errors back
   onto form fields (`formErrors.ts`).
9. **Feedback:** `sonner` toasts for transient results, `ErrorState` for full-page failures, an `ErrorBoundary` at the
   app root, a `ConfirmDialog` for destructive actions.
10. **Logout and user switch:** reset cached user data with `queryClient.removeQueries` (wrapped in
    `clearCachedUserData`). **Never `queryClient.clear()`**; it wipes unrelated cache and breaks active observers.
11. **Styling:** Sass using the 7-1 structure (`abstracts/`, `base/`, `layouts/`, `components/`, `pages/`, one
    `styles.scss` entry). Take only the boilerplate from the reference styles repo
    (github.com/kishanperumandla/styles); drop its vendors/bootstrap, compiled CSS and sample pages.
12. Scripts: `dev`, `build` (`tsc -b && vite build`), `typecheck`, `lint` (oxlint), `format` (prettier), `test`
    (`vitest run`), `test:watch`.

**Why:** TanStack Query handles caching, loading and invalidation for server data, so components stay simple. Keeping
Redux for UI state only avoids duplicating server data in two places. The proxy removes a whole class of CORS and
cookie problems in development.

---

## Phase 5. Feature-folder structure for the frontend

Reorganize `web/src` from type-based folders (`pages/`, `hooks/`, `services/`, `schemas/`, `components/`) to
feature-based folders, so everything for one feature lives together:

```
web/src/
  app/        App.tsx, NotFound.tsx, queryClient.ts, providers/ (AppProviders, QueryDevtools)
  features/
    auth/       api/, context/, hooks/, pages/, schemas/, queryKeys.ts, clearCachedUserData.ts
    orders/     api/, components/, hooks/, pages/, schemas/, queryKeys.ts
    dashboard/  pages/
  layouts/    AuthenticatedLayout, UnAuthenticatedLayout, Header
  shared/     components/ (ui/, ErrorBoundary), lib/ (apiClient, apiError, env, format, formErrors, zodHelpers, errorMessages)
  store/      Redux slice and typed hooks
  styles/     Sass 7-1
  main.tsx
```

Rules: a feature may import from `shared/`; features do not import each other's internals; tests sit next to the
code they test. Do this on its own branch (`feat/feature-folders`), move files with `git mv` semantics, then fix
imports and run `typecheck`, `lint` and `test` before merging.

**Why:** changes to "orders" touch one folder instead of five, and the feature boundaries make it obvious where a
future split or ownership line goes.

---

## Phase 6. Production-readiness hardening

Do these in order. Each has a "done when" check.

| Step | Work | Done when |
|---|---|---|
| 1 | **Backend tests** with Vitest + Supertest for auth, validation and ownership ("user A cannot read user B's order") | `npm test` in `api/` passes, and fails when you break ownership on purpose |
| 2 | **CI** with GitHub Actions: install, typecheck, lint, test, build for `api/` and `web/` on every PR | A PR shows green or red checks |
| 3 | **Structured logging** with Pino and a request ID on every line | One request's logs can be found by its ID |
| 4 | **Transactions** for multi-step writes; read `EXPLAIN ANALYZE` on the orders list | You can show a rollback and an index being used |
| 5 | **Docker + Docker Compose** for API + Postgres (+ web) | A fresh clone runs with one command |
| 6 | **OpenAPI/Swagger** document for the routes (or shared zod types) | Swagger UI renders and matches reality |
| 7 | **Roles/RBAC** with a permission middleware | Admin and customer behave differently, with tests |
| 8 | **MSW**, then **Playwright** end-to-end, then an **accessibility** pass (axe, keyboard, WCAG 2.2) | One E2E test covers login, create order, logout |
| 9 | **Sentry**, secrets handling, `npm audit`, refresh tokens and token revocation, CSRF understanding | You can describe what happens when a token is stolen |

Also worth adding: ESLint alongside oxlint (job posts name it), Husky + lint-staged pre-commit hooks, separate
dev/QA/prod config, bundle-size and Lighthouse checks, idempotency keys for order creation, correlation IDs, API
versioning rules, backward-compatible migrations, Testcontainers for DB tests.

**Why:** tests only protect you if CI always runs them; logging and error tracking are how you debug what you cannot
reproduce; Docker gives everyone the same environment and a path to deployment.

---

## Phase 7. Split into microservices behind an API gateway

Do this only after the single API is tested, containerised and stable. The split is mostly moving folders, because
the Phase 3 modules already have clean boundaries.

1. **Choose boundaries from the modules:** for example `auth-service` (users, login, tokens) and `orders-service`
   (orders). Each service owns its code, its `package.json`, its Dockerfile and its health endpoint.
2. **Data ownership:** each service owns its tables. Services never read each other's tables. If `orders-service`
   needs user information it calls `auth-service` over HTTP or relies on claims in the JWT. Start with one shared
   Postgres instance but separate schemas or table ownership; move to separate databases only when needed.
3. **API gateway** (e.g. a small Express/http-proxy service, or nginx/Traefik) in front of everything:
   - Routes `/api/v1/auth/*` to auth-service and `/api/v1/orders/*` to orders-service.
   - Terminates CORS, rate limiting and request-ID creation; forwards the cookie/JWT.
   - Verifies the JWT once, or passes it through to services that each verify it with a shared secret/public key.
4. **Frontend does not change.** It still calls only `/api/v1/...` through the same Vite proxy (dev) or the gateway
   (prod). That was the reason for the `/api/v1` prefix in Phase 3.
5. **Docker Compose** gets one entry per service, the gateway, Postgres and web; services talk over the Compose
   network by service name.
6. **Cross-service concerns:** request ID propagation, consistent error shape, shared validation or contract package
   (OpenAPI/zod types), per-service CI, health checks used by the orchestrator.
7. **Things to know but not adopt yet:** Redis, message queues (RabbitMQ/BullMQ), Kafka, distributed transactions,
   CQRS, Kubernetes. Be able to say in one sentence what each solves and why you did not need it yet.

**Why:** splitting too early adds network failures, deployment overhead and data-consistency problems with no
benefit. Splitting a well-modularised monolith is cheap. Splitting a tangled one is a rewrite.

---

## Phase 8. Optional experiment branches (keep local, never push)

Two experiments are kept in local git only, on purpose, and are never pushed or opened as PRs:

- `feat/architecture-views`: dependency-cruiser, Skott and a bundle visualizer, with
  `docs/architecture-visualization-setup.md`.
- `feat/mui-components`: MUI wrappers over the Sass-based UI, with a CSS-variables bridge so Sass stays the source of
  truth and MUI supplies behaviour.

To resume: check out the branch, merge `main` into it, then run `npm install` in `web/`.

---

## Key decisions and the reasons behind them

| Decision | Reason |
|---|---|
| Flyway with plain SQL migrations | Established tool, repeatable schema changes, no ORM magic. Applied migrations are never edited. |
| Database creation done by hand, outside Flyway | Flyway needs a database to connect to first. |
| `pg` with plain SQL, no ORM | Learn SQL and pooling directly; explicit queries are easy to review and index. |
| Modular monolith first, services later | Avoid distributed-system cost until boundaries are proven. |
| `/api/v1` prefix and Vite proxy | The frontend contract stays the same through the monolith, the gateway and any versioning. |
| JWT in an httpOnly cookie | JavaScript cannot read it (XSS-resistant); know the revocation trade-off versus server sessions. |
| 404 for other users' orders | Does not reveal that the record exists. |
| One error shape `{ error: { code, message, details } }` | Single error path on the frontend, easy to test. |
| zod on both client and server | Client for UX, server for security. Same schema language end to end. |
| TanStack Query for server state; Redux only for UI | Do not duplicate server data. Redux kept as a learning exercise and can be removed. |
| `removeQueries`, not `clear()`, when resetting user data | `clear()` wipes unrelated cache and active observers. |
| Classic `<Routes>/<Route>` JSX router, lazy default-exported pages | Matches the author's reference project style; easy to read. |
| Sass 7-1 as the styling source of truth | Familiar structure; MUI (if used) only adds behaviour. |
| Feature folders in `web/src` | Related code changes together; clear future ownership lines. |
| Flyway, oxlint and Redux are all defensible choices | Be ready to explain each; add ESLint knowledge because job posts ask for it. |

---

## Working-style rules for whoever implements this

- Write **heavily commented code**: for each part, say what it does, why it exists, and what breaks if it is missing.
  The reviewer learns by reading.
- Prefer real-world developer practice over shortcuts. When something is practice-only (for example plain-text seed
  passwords), say so explicitly.
- Ask clarifying questions before big plans. Give one small step at a time when teaching: what to run, why, what
  happens if skipped, and the output to expect.
- The owner runs git (commit, push, PR) themselves. Keep one branch per change.
- Re-scan the repo before trusting any "we have X" claim in an old note; notes go stale.

---

## Interview-prep checklist (answer out loud, files closed)

- [ ] Walk one request end to end: browser, Vite proxy or gateway, Express middleware, controller, service,
      repository, Postgres, and back.
- [ ] Explain `httpOnly`, `secure` and `sameSite`, and what CSRF is.
- [ ] Explain JWT versus sessions and how to revoke each.
- [ ] Explain why the server validates even though the form already did.
- [ ] Explain server state versus client state, query keys, and what invalidation does.
- [ ] Explain what stops user A from reading user B's order by changing the ID.
- [ ] Explain why migrations exist and why applied ones are never edited.
- [ ] Explain why a connection pool is needed and what the pool `error` listener prevents.
- [ ] Explain offset versus cursor pagination.
- [ ] Explain the composite index `(user_id, id)` and prove it is used with `EXPLAIN ANALYZE`.
- [ ] Write a Vitest test with a mock; explain `render`, `screen`, `findBy` versus `getBy`.
- [ ] Explain what CI does and show one running on the repo.
- [ ] Explain what Docker solves and run the app with Compose.
- [ ] Say in one sentence each what Redis, queues, Kafka, GraphQL and Kubernetes solve and why they were not needed.
- [ ] Explain when to use a toast versus a full-page error state.
- [ ] Justify (or remove) Redux, and explain why Context was used for auth.

Fundamentals to revise alongside: closures, the event loop, promises and async/await, TypeScript (`unknown` vs `any`,
generics, narrowing), React rendering, keys, hook rules, `useEffect` dependencies, SQL joins, `GROUP BY`,
transactions and isolation levels, N+1 queries, XSS, CSRF, SQL injection.
