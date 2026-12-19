# Session handoff: read this first in a new chat

Written for: a Claude session continuing this project with the owner (the owner is learning full-stack development).

## How to work with the owner
- **Do not write the implementation code.** The owner writes it to learn. For each step explain: what to build, why it
  exists, what breaks if it is missing, how to verify. Review the code they paste. Short fragments, tables of expected
  inputs and outputs, and SQL experiments are fine; whole files are not.
- Exception: for SQL migration files the owner explicitly asked me to write them once. Ask before writing any file again.
- The owner runs git (commit, push, PR) and the terminal commands (flyway, psql) themselves. Give commands, do not run
  them. Mac terminal, zsh, Postgres 18.6 via Homebrew, Flyway 13.
- Code in this repo is heavily commented (what, why, what breaks if missing). Keep that style when reviewing.
- Treat the owner's email and project details as private.

- **Wording (owner's standing request, 2026-12-07):** use precise, literal language. No figurative or vague phrases. Say which file,
  function, request or process a word refers to, and whether it is code or something that happens at runtime. If an analogy
  helps, label it as an analogy and then say what it means literally.

## Current status (2026-12-12)
Newer than the "Done so far" list further down, which is the early history and is out of date.
- Done: Stage 4 (auth with an HttpOnly cookie JWT, `requireAuth`, `requireRole`, rate limiters), Stage 5 (products CRUD with
  soft delete), product images (5.6) with real S3 and CloudFront (`media-storage.md`), and Stage 6 orders: create (one
  transaction, server-side prices, optional `Idempotency-Key`), list, get one, cancel (`orders.md`). `withTransaction` is in `api/src/db.ts`.
- Stage 7 done (`testing.md`): Vitest and Supertest, the `ecomm_db_test` database, helpers in `src/test/factories.ts` and a fake S3 in `src/test/fakeStorage.ts`, 141 tests in 15 files (orders, products, product images, auth and login token, validation, rate limiters, error handler, pg and transport error mappers), oxlint and Prettier (`npm run lint`, `npm run format:check`), and the GitHub Actions workflow `.github/workflows/api.yml`. The workflow ran green on pull request #3 (merged), and the ruleset `protect main` requires the `test` check. Still to do: watch branch protection block a red pull request once, and decide whether to also require a pull request before merging. Work now goes through a branch and a pull request, not straight to `main`. Optional: an admin side for orders.
- Open items: set `trust proxy` before deploying behind a proxy; a cleanup job for `pending` images; no tests yet for the products and image routes;
  smaller hardening items listed in the earlier final check (redaction depth, `Cache-Control: no-store` on auth responses,
  register email enumeration via 409).
- The owner writes the code themselves unless they say "implement". For the images work the assistant wrote the docs.

## Documents (all in `docs/`)
| File | Purpose |
|---|---|
| `fullstack-implementation-plan.md` | The **reference** project plan (phases 0-8). Source of the target lifecycle. |
| `current-project-roadmap.md` | The plan for THIS project: Stages 0-12, mapped to the reference. Follow it in order. |
| `pg-error-handling-guide.md` | Postgres error mapping design, 20 scored scenarios, migration fixes S1-S10, confirmed decisions. |
| `error-codes.md` | A table of every API error `code`. Add a row in the same commit as any new code. |
| `media-storage.md` | Product image upload design: S3, presigned POST, CloudFront, the 3-request flow, known gaps. |
| `testing.md` | How the automated tests work: Vitest and Supertest, the `ecomm_db_test` database, isolation rules, what is covered. |
| `orders.md` | Orders design: server-side prices, transactions, stock rules, ownership, cancel, tests done, known gaps. |
| `flyway.md` | How to create a timestamped migration file. |

## The project
- Monorepo: `api/` (Node + Express 5 + TypeScript, ESM, `pg`, zod, pino, bcrypt), `db/` (Flyway), `docs/`. No `web/` yet.
- Domain: e-commerce (`users`, `products`, `orders`, `order_items`). Database `ecomm_db`, user `kishanpermand`.
- Branch: `error-handle-revamp` (main branch is `main`).
- Modules in `api/src/modules`: `auth`, `user` (singular), `orders`, `products`. Only register works end to end.
- Existing strengths to keep: `AppError` with kinds, `kind -> status` table, global error handler (flat response
  `{ code, message, details?, requestId }`), pino logger with redaction, request-id middleware, graceful shutdown,
  pool error listener, zod-validated env. Files were renamed: `envSchema.ts`, `globalErrorHandler.ts`,
  `auth.repository.ts` (check `git status`; some renames are not committed).

## Decisions made (do not re-ask)
1. Orders model: `orders` + `order_items` with a `unit_price` snapshot.
2. DB errors: translated in ONE place, the `query()` wrapper in `api/src/db.ts` (`mapTransportError` then `mapPgError`,
   unknown errors wrapped as an internal `AppError` with `cause` and `logContext`). Repositories have no `try/catch`; the
   global handler keeps only a transport-error net. External services follow the same rule via `api/src/integrations/`.
   Details: `pg-error-handling-guide.md` section 2.2. (Supersedes the earlier "repository plus handler safety net".)
3. DB down returns **503**.
4. `users.age` required, 1 to 149 (DB check and zod must match).
5. Keep ESM, `bcrypt`, folder name `user`, flat error shape.
6. Constraint names stay Postgres-style (`users_email_key`, `orders_user_id_fkey`, `users_age_check`, ...), not `uq_/fk_/ck_`.
7. Migrations use timestamp versions, in `db/migration/<table>/`, plus `db/migration/shared/` for the updated_at trigger.

## Done so far
- Old database dropped, `ecomm_db` recreated, five migrations applied with `flyway migrate`:
  users, products, orders, order_items (in the `orders/` folder), updated_at trigger (in `shared/`).
- Schema experiments run in psql. Confirmed: `23514` (`users_age_check`, `users_email_lowercase_check`,
  `products_stock_quantity_check`), `23502` (has `err.column`, no constraint), `23503` (`orders_user_id_fkey`),
  `22P02`, `22001` (no table/column/constraint), `42P01`, `23505` (`users_email_key`). Findings: Postgres reports only
  the first violated constraint per statement; a literal `id = 99999999999` returns 0 rows (22003 appears only with a
  typed parameter); `updated_at` trigger works.
- Not yet tested (optional): deleting a product that has `order_items`, deleting a user with orders. There are leftover
  test rows (`a@x.com` user, `Pen` product) to delete.

> Status note: steps 1 to 4 below (isPgError, `mapPgError`, repository, handler) and the pool timeouts are implemented, and
> the design has since moved to the `query()` wrapper (decision 2). The list below is kept as the original plan.

## Next: roadmap Stage 0 and the error-handling code (guide Part 4)
Current step is **Step 1**: tighten `isPgError` in `api/src/utils/errors.ts`:
1. A real SQLSTATE matches `/^[0-9A-Z]{5}$/`; add that to `isPgError` (keep the optional `expectedCode` and the
   `err is PgError` return type).
2. Add `isNetworkError` for `ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`, `ENOTFOUND`, `EPIPE`, `EHOSTUNREACH` (named constant).
3. Add a message-based check for the two code-less pg errors: `timeout exceeded when trying to connect` and
   `Connection terminated unexpectedly`.
4. Verify with four inputs (pg code, network code, plain Error, non-Error).

Then, in order: (2) `utils/pgErrors.ts` with `mapPgError`: specific rules, class fallback, constraint-to-code lookup
table, per-operation context; (3) replace the inline `23505` block in `user.repository.ts`; (4) safety net in
`globalErrorHandler.ts` with `pgCode` and `constraint` log fields; (5) pool timeouts in `db.ts`; (6) zod schemas matching
the DB and `docs/error-codes.md`. Also fix in the same pass: `UserRow` uses `first_Name`/`last_Name` (wrong case), `id`
should be a number, `UserRow` lacks `role`.

Known open code issues (roadmap section 2.3): wrong `Request<RegisterInputBody>` generic in `auth.controllers.ts`,
`package.json` lacks `build`/`start`/`typecheck`, `.env.example` out of date, `getEnv` stub and unused `SERVER_HOST`,
`JWT_TOKEN` should become `JWT_SECRET` (min 32).

## Suggested first message in the new chat
"Read docs/session-handoff.md, docs/current-project-roadmap.md and docs/pg-error-handling-guide.md. I'm starting Step 1
(isPgError). Here is my code: ..."
