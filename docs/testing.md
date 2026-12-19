# Testing

How the automated tests of the API work. Written 2026-12-19 (Stage 7, steps 1 and 2).

## Tools

- **Vitest**: finds the files named `*.test.ts` under `api/src/`, runs the `it(...)` blocks and prints which passed or failed.
- **Supertest**: sends HTTP requests to the Express `app` inside the test process. `app.ts` only builds and exports the app, and
  `index.ts` is the file that calls `listen`, so tests need no port and do not clash with the dev server on port 3003.
- Commands (from `api/`): `npm test` (run once), `npm run test:watch` (run again on every save), `npm run typecheck` (also checks the
  test files). `npm run build` uses `tsconfig.build.json`, which leaves test files out of `dist/`.

## The test database

Tests use their own database, `ecomm_db_test`, never `ecomm_db`, because tests empty the tables before each test.

One-time setup:

```
createdb ecomm_db_test
cd db
flyway -url=jdbc:postgresql://localhost:5432/ecomm_db_test migrate
```

**Every new migration must be applied to both databases.** Run the same Flyway command once without `-url` (for `ecomm_db`) and once
with the `-url` above. If the second is forgotten, tests fail with errors such as "column does not exist".

Rules that keep the development data safe:

- The database name must end with `_test`. `resetDatabase()` in `src/test/database.ts` throws an error before deleting anything if it
  does not.
- `vitest.config.ts` sets every environment variable the app needs, with fake or test-only values, and sets `DOTENV_CONFIG_PATH` to
  `/dev/null`. Without that line the `dotenv` library would fill every variable that is not set from `api/.env`, including real AWS
  keys (this was reproduced with a decoy `.env`). `/dev/null` works on macOS and Linux.
- `LOG_LEVEL` is `silent` in tests, so the output shows only test results.

## Isolation between tests

- `resetDatabase()` runs `TRUNCATE order_items, orders, product_images, products, users RESTART IDENTITY CASCADE`. Ids restart at 1, and
  `flyway_schema_history` is left alone. **If a new table is added, add it to that list**, or its rows stay between tests.
- A test file that uses data calls `resetDatabase()` in `beforeEach`.
- `fileParallelism: false` in `vitest.config.ts` runs test files one after another. They share one database, and when two files ran
  at the same time, one file's reset deleted the other file's rows (reproduced: `expected 0 to be 1`). Tests inside one file already
  run one after another.
- The database connection pool does not need to be closed by the tests; Vitest ends its worker processes when the tests finish.

## What is covered so far

- `src/app.test.ts`: unknown URL answers 404 `ROUTE_NOT_FOUND` with a `requestId` equal to the `X-Request-Id` header; a protected route
  without a cookie answers 401 `NOT_AUTHENTICATED`; a broken JSON body answers 400 `INVALID_JSON`. No database is used.
- `src/health.test.ts`: `/health` reports the database as up (proves the app connects to `ecomm_db_test`).
- `src/test/database.test.ts`: the name guard and `resetDatabase()` (empty tables, ids restart at 1, migration history kept).

## Not done yet

- Tests with real data: ownership of orders (user A cannot read or cancel user B's order), stock rollback, simultaneous orders for the
  last item, idempotency key, auth flows, validation, the error handler and the Postgres error mapper (see roadmap 7.2).
- Rate limiters keep counts in memory, and the register route allows 5 requests per 15 minutes per IP address. Tests that need many
  users should create them with SQL and a signed token, not through `/auth/register`.
- GitHub Actions (roadmap 7.3), so that tests run on every pull request, including creating the test database and running Flyway there.
- Lint and format (roadmap 7.4).
