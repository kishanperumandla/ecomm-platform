# Testing

How the automated tests, the linter and the formatter of the API work. Written 2026-12-19 and kept up to date through the end of Stage 7.
Current result: 16 test files, 143 tests, all passing (the first 141 also on GitHub Actions, pull request #3, merged). `npm run lint` prints
no warnings.

## Tools

- **Vitest**: finds the files named `*.test.ts` under `api/src/`, runs the `it(...)` blocks and prints which passed or failed.
- **Supertest**: sends HTTP requests to the Express `app` inside the test process. `app.ts` only builds and exports the app, and
  `index.ts` is the file that calls `listen`, so tests need no port and do not clash with the dev server on port 3003.
- **oxlint**: the linter. It reports likely mistakes. Settings are in `api/.oxlintrc.json`.
- **Prettier**: the formatter. Settings are in `api/.prettierrc.json` (`printWidth` 120).
- Commands (from `api/`):
  - `npm test` runs the tests once. `npm run test:watch` runs them again on every save.
  - `npm run typecheck` also checks the test files. `npm run build` uses `tsconfig.build.json`, which leaves test files out of `dist/`.
  - `npm run lint` runs oxlint. `npm run format` rewrites `src/` in the agreed style. `npm run format:check` only reports (CI uses it).

**Why oxlint and not ESLint:** `typescript-eslint` accepts TypeScript up to 6.0, and this project uses TypeScript 7, so `npm install`
refuses it. oxlint does not depend on the `typescript` package. It does not use type information, so type errors are found by
`npm run typecheck`, not by the linter. If `typescript-eslint` supports TypeScript 7 later, switching to ESLint is a small job.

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

## Helpers (`src/test/factories.ts`)

- `createUser(email, role = "customer")` inserts a user with SQL and returns `{ id, email, role }`. The stored password hash is fake.
- `cookieFor(user)` returns the value for the `Cookie` header, signed with the app's own `signToken`. Tests use it instead of
  `POST /auth/login` because login is rate limited and bcrypt is slow.
- `createProduct({ name, price, stock })` returns the product id.
- `createOrder(userId, lines)` inserts an order and its lines with SQL. It does **not** change stock: create the product with the stock
  the test wants to start from.
- Set up data with the simplest means (SQL), not with the feature under test, so a test fails only for the reason it is about.

## What is covered

Integration tests (real HTTP requests, real test database):

- `src/app.test.ts` (4 tests): unknown URL gives 404 `ROUTE_NOT_FOUND` with a `requestId` equal to the `X-Request-Id` header; a
  protected route without a cookie gives 401 `NOT_AUTHENTICATED`; a broken JSON body gives 400 `INVALID_JSON`; a body over 100 kb gives
  413 `PAYLOAD_TOO_LARGE`.
- `src/health.test.ts`: `/health` reports the database as up.
- `src/test/database.test.ts`: the name guard and `resetDatabase()`.
- `src/modules/orders/order.ownership.test.ts` (6 tests): another customer and an admin get 404 `ORDER_NOT_FOUND` for someone else's
  order; lists show only the user's own orders; another customer cannot cancel, and the database is unchanged; the owner can read and
  cancel (control tests) and the stock comes back.
- `src/modules/orders/order.create.test.ts` (7 tests): total and stock after an order; **rollback** when the second product has too
  little stock; hidden and unknown products give the same `PRODUCT_NOT_AVAILABLE`; a client price is ignored; two simultaneous orders
  for the last item give one 201 and one 422; the same `Idempotency-Key` creates one order (200 with `Idempotent-Replayed`); the same
  key for a different order gives `IDEMPOTENCY_KEY_REUSED`.
- `src/modules/orders/order.validation.test.ts` (16 tests): bad bodies (no items, empty, over 20 items, quantity 0, 101, 1.5, -2,
  missing, text `productId`, duplicate product), a bad `Idempotency-Key`, a bad order id, `limit` over 100, an unknown status filter; each
  answers 400 and names the wrong field; no order is created.
- `src/modules/auth/auth.test.ts` (12 tests): register creates a customer even if the body asks for `admin`, saves a bcrypt hash and
  never returns it; duplicate email gives 409 `EMAIL_DUPLICATE`; different passwords give 400; login sets an HttpOnly cookie and puts no
  token in the body; capital letters in the email work; a wrong password and an unknown email give identical answers; logout; `/auth/me`;
  a cookie that is not a token and a token whose user was deleted give 401 `INVALID_TOKEN`; a customer on an admin route gets 403.

- `src/modules/products/product.test.ts` (24 tests): public list (id order, `total`, paging, case-insensitive search, `%` in the search is
  not a wildcard, limit over 100 gives 400, removed products are hidden), get one (`price` is a number, `images` is a list, the same 404
  `PRODUCT_NOT_FOUND` for unknown and removed products, bad ids give 400); admin create (name trimmed, stock defaults to 0, seven bad
  bodies give 400 with the field named and nothing saved), update (only the sent fields change, empty body gives 400, unknown id gives
  404), delete (the row stays with `is_available` false, 404 afterwards, unknown id gives 404); a customer gets 403 on all three admin
  routes and nothing changes; no cookie gives 401.

- `src/modules/products/image.test.ts` (14 tests): the upload flow with a **fake S3** (see below). Upload ticket (key chosen by the server
  inside `products/<id>/`, a `pending` row, type not allowed gives 400, unknown product gives 404, 8 images gives 409); confirm (a real
  JPEG becomes `ready` and shows on the public product; file not uploaded gives 422 `IMAGE_NOT_UPLOADED`; a text file and a PNG declared
  as JPEG give 422 `IMAGE_INVALID` and the file and row are removed; confirming twice is safe; second image gets position 1; an image
  of another product gives 404); delete (row and file removed, 404 for an unknown image); a customer gets 403 on all three routes.

- `src/modules/auth/session.test.ts` (5 tests): the app does not just believe the login token. The role is read from the database on every
  request (a demoted admin gets 403 at once with the old token, a promoted customer gets access without a new login, `/auth/me` shows the
  current role); a token signed with another secret and an expired token both give 401 `INVALID_TOKEN`.
- `src/middlewares/rate-limit/authRateLimits.test.ts` (3 tests): 12 successful logins are fine (only failures count); the 11th failed login
  gives 429 `RATE_LIMITED` even with the right password; the 6th register request gives 429. **The tests in this file share counters and
  must stay in this order.**
- `src/middlewares/rate-limit/generalRateLimit.test.ts` (2 tests): the 101st request gives 429; `/health` is still answered after that
  (it is registered before the limiter).
- `src/middlewares/rate-limit/imageRateLimit.test.ts` (2 tests): the 31st image request of an admin gives 429; a customer still gets 403
  afterwards, because `requireRole` runs before `imageUploadLimiter` in `image.routes.ts` (refused requests do not use up the allowance).

Unit tests (no HTTP, no database):

- `src/middlewares/error-handler/globalErrorHandler.test.ts` (12 tests): status, code and details for `AppError`, `ZodError`, body
  parser errors and unexpected errors; a 500 never contains the real message; connection refused gives 503; `requestId` is always
  present; log level (`error` for 500, `warn` for 401, `info` for other 4xx), logged once; no second answer when headers were sent.
- `src/utils/pgErrors.test.ts` (18 tests): every named constraint, unknown constraints, foreign keys for create and delete, the class
  fallback (22, 23), codes that must stay untranslated (23502, 42P01, 28P01), and that the database message never reaches the client.
- `src/utils/transportErrors.test.ts` (11 tests): connection refused, pool timeout, dropped connection, SQLSTATE groups 08, 40, 53, 57
  and 58 give 503; constraint errors and programming mistakes are not reported as outages.

## Replacing S3 in tests (`src/test/fakeStorage.ts`)

Tests must never call AWS. `fakeStorage.ts` exports the same function names as `src/integrations/storage/storage.ts`
(`createUploadTicket`, `headObject`, `readFileStart`, `deleteObject`, `publicUrl`, `MAX_IMAGE_BYTES`) but keeps files in a `Map` called
`fakeBucket`. A test file that touches images starts with:

```ts
vi.mock("../../integrations/storage/storage.js", () => import("../../test/fakeStorage.js"));
```

Vitest runs `vi.mock` before the imports, so the image service gets the fake, and the real S3 client is never created. `putFakeFile`
acts like the browser sending the file to S3, and `fakeBucket.clear()` in `beforeEach` empties the bucket between tests. **If a function is
added to `storage.ts`, add it to `fakeStorage.ts` too**, or the code that calls it fails in tests.

## Rules for writing new tests

- Check the `code` of an error, not its `message`. The message may be reworded.
- Put a control test next to every "must be refused" test (the allowed case), so the refusal cannot pass for the wrong reason.
- After a change that must not happen (a refused cancel), also read the database, not only the HTTP answer.
- Rate limiters keep counts in memory for the whole run of one test file, per IP address, and Supertest always comes from the same
  address. `POST /auth/register` allows 5 requests per 15 minutes, failed logins 10, the image routes 30 (together), and every route
  behind `generalLimiter` 100. `auth.test.ts` sends 3 register requests and 3 failed logins, and `image.test.ts` sends 25 image
  requests. Count before adding more, or create users with `createUser`. A test that must reach a limit goes in its own file (see
  `src/middlewares/rate-limit/`), because it blocks the address for the rest of that file.
- Check that a new test can fail: break the code it protects for a moment and look at the failure. Note that the stock check exists
  twice (the `AND stock_quantity >= $2` condition and the `products_stock_quantity_check` constraint), and both give
  `INSUFFICIENT_STOCK`, so removing only one is not noticed by the tests.

## GitHub Actions (`.github/workflows/api.yml`)

Runs on every pull request into `main` and on every push to `main`. One job on `ubuntu-latest`, with a `postgres:18` service
(user `kishanpermand`, database `ecomm_db_test`, `trust` login without password; the server exists only during the run). Steps:
checkout, Node 24 with npm cache, `npm ci`, `npm run lint`, `npm run format:check`, Flyway 13 from the Docker image on the migration
files, `npm run typecheck`, `npm test`, `npm run build`. The test settings come from `vitest.config.ts`, so no secrets are stored in GitHub.

The values in the `postgres` service (user, database, no password) must match `DB_USERNAME`, `DB_NAME` and `DB_PASSWORD` in
`vitest.config.ts`.

**Confirmed on GitHub (2026-12-19, pull request #3):**
- The first run was green (`API / test`, 54 seconds for the job, 1m 1s for the whole run), so the migration step with the Flyway
  container and the Postgres `trust` login works. Right after the pull request was opened, the Checks tab showed 0 for a short time. The
  run had not started yet; refresh the page.
- A deliberate failure (`toBe(404)` changed to `toBe(405)` in `app.test.ts`) turned the check red, and changing it back turned it green.
  At that time no rule existed, and GitHub still showed "Able to merge, some non-required checks are failing": a check blocks nothing
  until it is required.
- The pull request was merged with a merge commit (`37e5df9`).

**Branch protection:** the ruleset `protect main` is active on `main` (Settings, Rules, Rulesets). It restricts deletions, blocks force
pushes, and requires the status check `test` (from GitHub Actions) to pass. The bypass list is empty, so it applies to the owner too.
What has not been watched yet is the merge button being disabled on a red check, because the rule was created after the deliberate
failure. Check it on the next pull request: push a failing test on purpose, look for "Required statuses must pass before merging",
then fix it.

**Workflow for a change from now on:** `git switch -c <branch>` from an up-to-date `main`, commit, `git push -u origin <branch>`, open a
pull request into `main`, wait for `API / test`, merge on GitHub, then `git switch main` and `git pull --ff-only`. If local `main` has
commits that GitHub's `main` does not have, `git pull` will say "diverged"; do not reset before checking `git status -sb` and
`git log --oneline origin/main` (this happened once, when the first branch was made from a local `main` that was ahead of GitHub).

## Not done yet

- Watching branch protection block a red pull request (see the GitHub Actions section), and deciding whether the ruleset should also
  require a pull request before merging (it only requires the `test` check, and it blocks deletion and force pushes).
- Not covered by tests: the real S3 calls (the fake replaces them, so a wrong setting for the real bucket is found only with a real
  upload, as in `media-storage.md`).
