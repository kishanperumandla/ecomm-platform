# Guide: Postgres error handling and schema fixes (read this before Stage 0 of the roadmap)

Written for: you, as a learning guide. No implementation code is included, only what to change, why, and what happens
with and without it. Related: `docs/current-project-roadmap.md` (Stage 1 and Stage 3.1).

---

## Part 1. Why "only 23505 is translated" is a problem

### 1.1 What happens today when Postgres rejects a query

1. Postgres rejects the query and sends an error with a **SQLSTATE** (a 5-character code such as `23503`), plus the
   `constraint`, `table`, `detail` fields.
2. `pg` throws it as an `Error` with those fields (`err.code === "23503"`).
3. Your repository only checks for `23505 + users_email_key`. Everything else is rethrown unchanged.
4. Your global handler does not recognise it as `ZodError`, `AppError` or a body-parser error, so it falls to the last
   line: **status 500, `INTERNAL_SERVER_ERROR`, "Something went wrong"**.

The result is that the client did something fixable ("that product does not exist") and gets the same answer as a server
crash. The frontend cannot show a useful message, and your 5xx alerts fill with user mistakes, so real outages hide
among them.

### 1.2 The principle to follow (decide this once, apply it to every code)

Ask: **what can the caller do about it?**

| Who is at fault | Meaning | Response | Log level |
|---|---|---|---|
| The client (bad or conflicting data) | They can fix the request | 4xx with a **specific** `code` and `details` | `info` / `warn` |
| Infrastructure, temporary (DB down, deadlock, timeout, pool full) | They can retry later | **503** with a generic message | `error` |
| Us (bug, missing migration, wrong credentials, bad SQL) | Nothing | **500** generic, never expose details | `error` (alert-worthy) |

The key rule: a bug must **not** be dressed up as a 4xx. If a repository passes `undefined` and gets `23502 not null`,
telling the user "400, field is required" hides a bug you need to see.

### 1.3 Other fixes the same change requires

1. **`isPgError` is too loose.** It returns true for any `Error` with a string `code`. Node network errors such as
   `ECONNREFUSED` also have a string `code`, so a DB-down error is treated as a "Postgres error" and gets typed as
   `PgError`. Fix: a real SQLSTATE is exactly 5 characters from `0-9A-Z`; check with a pattern, and treat Node codes
   (`ECONNREFUSED`, `ETIMEDOUT`, `ENOTFOUND`, `ECONNRESET`) as a separate category.
   *If not fixed:* connection failures never match a "Postgres error" rule, or worse, match the wrong rule.
2. **Some failures have no code at all.** `pg` throws plain errors: `timeout exceeded when trying to connect` (pool
   exhausted) and `Connection terminated unexpectedly` (DB restarted). They can only be detected by message text, so
   keep those checks in one function with a comment that explains why.
3. **Zero rows is not an error.** `UPDATE ... WHERE id = $1` that matches nothing returns `rowCount: 0` and no
   exception. "Not found" (404) is the service/repository checking `rows[0]`, not the mapper.
4. **The same code can mean different things.** `23503` is raised when you insert an order for a missing product and
   also when you delete a product that still has orders (your `ON DELETE RESTRICT`). The constraint name is the same
   in both. So the mapping depends on **which operation was running**:
   - `orders.create` -> `PRODUCT_NOT_FOUND` (404 or 422)
   - `products.remove` -> `PRODUCT_IN_USE` (409)
   The mapper therefore takes a **context** from the caller (a small per-operation override table), not one global answer.

---

## Part 2. How each error occurs in *your* app, with a score

Score = **Likelihood (1-5) x Impact (1-5)**. Likelihood is how easily it happens in this project. Impact is the damage if
it becomes an unexplained 500. "Handle" tells you the response policy.

| # | SQLSTATE / signal | Name | Concrete scenario in your app | L | I | Score | Handle as |
|---|---|---|---|---|---|---|---|
| 1 | `23514` | check_violation | **Stock decrement.** Two buyers order the last item; `SET stock_quantity = stock_quantity - $1` makes stock negative and trips `products_stock_quantity_check`. Also `quantity = 0` or negative price sent by another client | 4 | 4 | **16** | 422 `INSUFFICIENT_STOCK` (stock constraint) or 422 `CONSTRAINT_VIOLATION` (others) |
| 2 | `23505` | unique_violation | Register twice with the same email (already done). Future: unique product name | 5 | 3 | **15** | 409, code chosen **by constraint name** from one lookup table (not hard-coded in each repo) |
| 3 | DB down: `ECONNREFUSED`, `ETIMEDOUT`, `ENOTFOUND`, `ECONNRESET`, class `08*`, `57P01/02/03`, `Connection terminated unexpectedly` | connection failure / admin shutdown | Postgres stopped, restarted, laptop sleeps, network drop. **You will see this when you stop Postgres** | 3 | 5 | **15** | 503 `SERVICE_UNAVAILABLE`, log `error` with `pgCode` |
| 4 | Pool timeout (no code; message text) | pool exhausted | A transaction forgets `client.release()`; after `max` leaks every request waits then fails | 3 | 5 | **15** | 503, log `error` (also a bug alarm) |
| 5 | `23503` | foreign_key_violation | `POST /orders` with `productId: 9999`; `DELETE` a product or user that has orders (your `ON DELETE RESTRICT`) | 4 | 3 | **12** | by **operation**: insert -> 422/404 `*_NOT_FOUND`; delete -> 409 `*_IN_USE` |
| 6 | `40P01` | deadlock_detected | Two order transactions lock products in opposite order: A locks product 1 then 2; B locks 2 then 1. Postgres kills one | 3 | 4 | **12** | 503 (client may retry) + `Retry-After`; real fix is to lock product ids in sorted order |
| 7 | `53300` | too_many_connections | Several app instances x pool `max` exceed Postgres `max_connections` (default 100) | 2 | 5 | **10** | 503 |
| 8 | `22001` | string_data_right_truncation | **Possible today:** `email` is `VARCHAR(100)` but zod has no max, so a 150-character email passes validation and the insert fails. Same for `first_name` and `product_name` | 4 | 2 | **8** | 400 `INVALID_INPUT` (and fix with zod max) |
| 9 | `57014` | query_canceled (statement timeout) | A slow query hits `statement_timeout` (once you set it). A big unindexed list | 2 | 4 | **8** | 503, log `error` |
| 10 | `42P01`, `42703`, `42601` | undefined_table / undefined_column / syntax_error | Code deployed before migrations ran, or a typo in SQL. **You will see `42P01` right now** if the API runs before `flyway migrate` | 2 | 4 | **8** | **500**, log `error`. Never tell the user the table name |
| 11 | `22003` | numeric_value_out_of_range | `price: 1e12` (column is `NUMERIC(10,2)`, max 99,999,999.99); `stock_quantity: 3000000000` (INT max 2,147,483,647); **`GET /orders/99999999999`**: the id does not fit in INT | 3 | 2 | **6** | 400 `INVALID_INPUT` (or 404 for an id) |
| 12 | `22P02` | invalid_text_representation | `GET /orders/abc` when the id param was **not** validated and goes straight into `WHERE id = $1` | 3 | 2 | **6** | 400 `INVALID_INPUT` (a safety net behind zod) |
| 13 | `23502` | not_null_violation | The repository passes `undefined`/`null` for a required column. Zod should have caught it, so this means a **bug** | 2 | 3 | **6** | **500** (not 400; it signals a code bug), log `error` |
| 14 | `22021` / `22P05` | invalid byte sequence | A JSON string containing `\u0000` is valid JSON, but Postgres text cannot hold NUL | 2 | 3 | **6** | 400 `INVALID_INPUT` |
| 15 | `2201W`, `2201X` | negative LIMIT / OFFSET | `?limit=-5` when the pagination schema lacks `.min(...)` | 3 | 2 | **6** | 400 (and fix with zod) |
| 16 | `22007`, `22008` | bad date/time | Orders list filter `?from=notadate` or `2026-13-45` passed to SQL | 3 | 2 | **6** | 400 `INVALID_INPUT` |
| 17 | `25P02` | in_failed_sql_transaction | After an error inside a transaction you ran another query without `ROLLBACK` | 2 | 3 | **6** | 500, bug |
| 18 | `28P01`, `3D000` | wrong password / database does not exist | A wrong `.env`, or the DB was dropped (**you did this today**) | 1 | 5 | **5** | 500/503, log `error`; this is an ops problem |
| 19 | `40001` | serialization_failure | Only if you raise the isolation level to `REPEATABLE READ`/`SERIALIZABLE` (default is `READ COMMITTED`, which does not raise it) | 1 | 3 | **3** | 503 retryable; revisit if you change isolation |
| 20 | `55P03` | lock_not_available | Only with `NOWAIT` / `lock_timeout` | 1 | 2 | **2** | skip for now |

### 2.1 Design: rules by specific code first, then by class

SQLSTATE codes are grouped by their first two characters (the "class"). Instead of listing hundreds of codes, use two
layers:

1. **Specific rules** (the table above): `23505`, `23503`, `23514`, `23502`, `40P01`, `53300`, `57014`, ...
2. **Class fallback** for codes you did not list:

| Class | Meaning | Fallback |
|---|---|---|
| `22` | data exception (bad value) | 400 `INVALID_INPUT` |
| `23` | integrity violation (unlisted) | 409 `CONSTRAINT_VIOLATION` |
| `08`, `53`, `57`, `58` | connection / resources / shutdown | 503 |
| `40` | transaction rollback | 503 (retryable) |
| `28`, `3D`, `42`, `25` | auth, missing object, syntax, transaction state | 500 (bug or ops) |
| anything else | unknown | leave as is; the handler's generic 500 applies |

*If you skip the class fallback:* each new Postgres code you meet in production is another 500 until someone writes a
rule.

### 2.2 Where the mapping runs

**Current design (supersedes the earlier "repository plus global-handler safety net" idea).** Each failure is translated
in exactly ONE place: the client that talks to the system. For the database that client is `query()` in `api/src/db.ts`;
repositories no longer have a `try/catch`.

- **`query(text, values, { operation })` in `db.ts`** wraps `pool.query` and translates, in this order:
  1. `mapTransportError` (`utils/transportErrors.ts`): no usable answer (network codes, pool timeout, SQLSTATE classes
     `08/40/53/57/58`) becomes a 503. First, because these errors have no SQLSTATE.
  2. `mapPgError` (`utils/pgErrors.ts`): Postgres answered and refused the data (`23505`, `23503`, `23514`, class `22`/`23`)
     becomes a 4xx. It gets the repository's `operation`, because the same code means different things per operation.
  3. Neither recognised it (a bug such as `42P01`, `23502`, a `TypeError`): wrapped as
     `AppError.internal("INTERNAL_SERVER_ERROR", ..., { cause, logContext: { dependency: "postgres" } })`. The client sees
     the same generic 500 as before; the log keeps the raw error as `cause`.
- **Repositories** only pass the operation. They never inspect pg errors.
- **Global handler** knows no provider. `AppError` passes through; `mapTransportError` stays only as a last-resort net
  for a raw network error that skipped a client wrapper (for example a future `pool.connect()` transaction).
- Always keep `cause: err` on the `AppError` so the original error reaches the logs but never the client.
- **Log fields:** for an `AppError` the handler logs `cause` (via `describeCause`: `pgCode`, `constraint`, `table`, never
  `detail`) and `context` (the `logContext`). Search `cause.pgCode`, not a top-level `pgCode`.
- **Future services (payments, mail):** same rule. One adapter per system under `api/src/integrations/` translates that
  system's errors (provider codes, plus transport errors via the shared `mapTransportError`) into `AppError`, wraps what it
  cannot classify, and sets `logContext`. See `api/src/integrations/README.md`. Never add provider checks to the handler.
- New error kinds for upstream systems: `BAD_GATEWAY` (502) and `GATEWAY_TIMEOUT` (504).

### 2.3 Related changes elsewhere (not in the mapper, but part of the same story)

- **Pool settings (`db.ts`):** `connectionTimeoutMillis` (without it a request waits forever for a free connection and
  scenario 4 never turns into an error), `max`, `idleTimeoutMillis`, and a `statement_timeout` (without it scenario 9
  never fires and one slow query can hold a connection for minutes).
- **Transaction helper:** always `ROLLBACK` in `catch` and `release()` in `finally` (prevents scenarios 4 and 17).
- **`Retry-After` header** on 503 and 429 (optional): tells well-behaved clients when to retry.
- **Zod limits that match the DB** (prevents 8, 11, 15): max lengths equal to the column sizes, number maximums, pagination
  `limit` 1-100 and `offset >= 0`, and ids as `z.coerce.number().int().positive().max(2147483647)`.
- **Tests (Stage 7):** one table-driven unit test per rule, using fake errors made with `Object.assign(new Error("x"),
  { code: "23503", constraint: "orders_product_id_fkey" })`. No database needed. Add a few real-DB integration tests.

### 2.4 See the errors yourself (run in `psql` after the migrations are applied)

Run `psql -U kishanpermand -d ecomm_db` and try these. Each is a live example of the scenario number above.

- Scenario 2 (`23505`): insert the same email twice into `users`.
- Scenario 5 (`23503`): insert into `orders` with `product_id = 99999`.
- Scenario 1 (`23514`): `UPDATE products SET stock_quantity = -1 WHERE id = 1;` or insert an order with `quantity = 0`.
- Scenario 13 (`23502`): insert a user with `first_name = NULL`.
- Scenario 12 (`22P02`): `SELECT * FROM orders WHERE id = 'abc';`
- Scenario 11 (`22003`): a **literal** `WHERE id = 99999999999` does NOT fail (Postgres compares it as bigint and returns
  0 rows). The error only appears with a typed parameter, which is what the `pg` driver sends:
  `PREPARE p(int) AS SELECT * FROM orders WHERE id = $1; EXECUTE p(99999999999);` Also try an insert with a `price` of
  `1000000000`.
- Scenario 8 (`22001`): insert a product with a 150-character `product_name`.
- Scenario 10 (`42P01`): `SELECT * FROM nonexistent;`
- Scenario 3: stop PostgreSQL (check your service name with `brew services list`), call any DB-backed endpoint, then
  start it again.

Look at the error text and the `SQLSTATE` (run `\set VERBOSITY verbose` first to see it, and the constraint name). The
names you see are what your mapper will key on.

---

## Part 3. What to change in your three migrations

I read `users`, `products`, `orders`. The structure is good (NOT NULL, CHECK, `ON DELETE RESTRICT`, FK indexes,
timestamps). The items below are what to fix. If you have **already run `flyway migrate`**, drop and recreate `ecomm_db`
and migrate again (editing an applied migration breaks Flyway's checksum). Once a database is shared, never edit; add
a new migration.

### S1. Name every constraint explicitly (highest priority, ties to Part 1)
- **Do:** write `CONSTRAINT users_email_key UNIQUE (email)`, `CONSTRAINT users_age_check CHECK (...)`,
  `CONSTRAINT products_price_check ...`, `CONSTRAINT products_stock_quantity_check ...`,
  `CONSTRAINT orders_quantity_check ...`, `CONSTRAINT orders_status_check ...`, `CONSTRAINT orders_user_id_fkey FOREIGN
  KEY ...`, `CONSTRAINT orders_product_id_fkey ...`.
- **Why:** your mapper picks the error `code` from the constraint name. Postgres generates names itself
  (`<table>_<column>_<kind>`), which is predictable today but changes if you restructure a constraint.
- **If missing:** an auto-generated name changes silently and the mapping stops matching; users get a generic error and
  nothing fails loudly.
- **If present:** the names are part of your code's contract, visible in the migration, safe to key on.

### S2. `users.age`: DB and zod disagree
- Today: DB `CHECK (age >= 0)`, and `age` is nullable. Zod: `z.number().int().positive()` (must be > 0) and required.
- **Do:** pick one rule and use it in both. Suggested: `age INTEGER NOT NULL` with `CHECK (age > 0 AND age < 150)` named
  `users_age_check`, and the same bounds in zod. (Or keep it nullable if age is optional in your product; then zod must
  say `.optional()` too.)
- **If missing:** inconsistent rules. Age 0 is rejected by the API but accepted by any other writer; a null age will break
  code that assumes a number.
- **If present:** one definition of "valid age", and the DB error is a true last-resort safety net.

### S3. Lengths: the DB limits must have matching zod limits
- Columns: `first_name`/`last_name`/`email` are 100; `product_name` 100; `product_description` 300. Zod has no `.max()` on
  any of them.
- **Do:** add matching `.max(...)` in zod. Consider widening `email` to `VARCHAR(255)` (emails may legally be up to 254
  characters) with zod `.max(254)`.
- **If missing:** a 120-character name returns `500` (scenario 8). Today a user with a long email gets an unexplained
  server error.
- **If present:** a clear 400 with the field name.

### S4. Upper bounds for numbers
- **Do:** zod `.max()` for `price` (`99999999.99`), `stock_quantity` (`2147483647`), `quantity` (a sane limit such as
  1000). Optional DB `CHECK (price <= 99999999.99)` is not needed because the column type already enforces it.
- **If missing:** scenario 11 (`22003`) becomes a 500 for oversize numbers.

### S5. `updated_at` never updates itself
- `DEFAULT NOW()` only fills it on **insert**. An `UPDATE` leaves the old value.
- **Do (recommended):** one migration that creates a `set_updated_at()` trigger function and attaches a
  `BEFORE UPDATE` trigger to each table. Alternative: every repository `UPDATE` must write `updated_at = NOW()`.
- **If missing:** `updated_at` equals `created_at` forever, which is a lie in debugging and in "recently changed" lists.
- **If present:** it is correct regardless of which code or tool edits the row.

### S6. Add `role` to `users` (needed for RBAC in the roadmap)
- **Do:** `role VARCHAR(20) NOT NULL DEFAULT 'customer'` with `CONSTRAINT users_role_check CHECK (role IN ('customer',
  'admin'))`.
- **If missing:** no admin concept; the product management routes in Stage 5 cannot be protected. Adding it later is a
  new migration (fine), but your DB is empty now, so it is cheapest to do it now.

### S7. Orders model: one product per order, no price snapshot
- Today an order has a single `product_id`, one `quantity`, and a `total_price`. There is no unit price saved.
- Two problems: (a) a real order contains several products; (b) if the product price changes later, you cannot verify or
  explain an old `total_price`.
- **Decide (see question 1 below):** `orders` + `order_items` (recommended in the roadmap), or keep it simple and add
  `unit_price NUMERIC(10,2) NOT NULL CHECK (unit_price >= 0)` to `orders`.
- **If neither:** history changes whenever a price is edited and "the customer paid X" cannot be proved.

### S8. Case-insensitive email at the DB level (cheap guard)
- Zod lowercases emails, but the DB `UNIQUE` is case-sensitive; another client could insert `A@x.com` and `a@x.com`.
- **Do:** `CONSTRAINT users_email_lowercase_check CHECK (email = lower(email))`. Keep `users_email_key` as it is so your
  existing mapping keeps working.
- **If missing:** duplicate accounts differing only by letter case. **If present:** the DB refuses them (it raises
  `23514`; map that constraint to `EMAIL_INVALID`).

### S9. Empty strings pass `NOT NULL`
- `''` is not NULL. Zod has `min(1)`, the DB does not.
- **Do (optional):** `CHECK (char_length(trim(product_name)) > 0)`, same for `first_name` and `last_name`.
- **If missing:** another writer can create nameless rows. Low priority; zod covers the API path.

### S10. Keep these as they are (they are correct)
- `ON DELETE RESTRICT` on both FKs: it blocks deleting a product or user that has orders. This is exactly why scenario 5
  has two meanings. In practice, prefer **soft delete** (`is_available = false`) for products.
- The indexes on `orders(user_id)` and `orders(product_id)`: Postgres does **not** index FK columns automatically.
  Later you may replace `idx_orders_user_id` with a composite `(user_id, id)` as in the roadmap; do it then, not now.
- `NUMERIC(10,2)` for money (not float). Note `pg` returns it as a **string**, so convert it in your row-to-object
  function.
- Timestamp-versioned file names. Just make sure every future migration also uses a timestamp.

### Summary checklist for the migrations
| # | Change | Priority |
|---|---|---|
| S1 | Name all constraints | Must |
| S2 | Align `age` rules (DB = zod) | Must |
| S3 | zod max lengths = column sizes | Must |
| S5 | `updated_at` trigger (or write it in every UPDATE) | Should |
| S6 | `role` column | Should (needed in Stage 4/5) |
| S7 | Order model decision | Must, before writing orders code |
| S4, S8 | Number bounds, lowercase check | Nice |
| S9 | Non-empty strings | Optional |

---

## Part 4. Your to-do list, in order

1. Decide the questions below.
2. Edit the three migration files (S1-S8), drop and recreate `ecomm_db`, run `flyway migrate`, then
   `flyway info` should show all `Success`.
3. Reproduce the errors in `psql` (section 2.4) and write down each real `SQLSTATE` and constraint name you see.
4. Tighten `isPgError` (1.3, item 1) and add the Node-network-error check.
5. Create the mapper (`utils/pgErrors.ts`): specific rules, then class fallback (2.1). Add one lookup table:
   constraint name -> `{ kind, code, message, details }`.
6. Call the mapper from each repository's catch block with an operation context (1.3, item 4). Replace the inline
   `23505` block in `user.repository.ts`.
7. Add the safety-net call in the global handler, plus `pgCode` and `constraint` log fields.
8. Set pool timeouts (2.3).
9. Add every new `code` to `docs/error-codes.md`.
10. Write the table-driven tests (can wait until Stage 7, but you can write the unit tests now since they need no DB).

When you finish a step, paste the code and I will review it.

## Decisions (confirmed)

| # | Decision |
|---|---|
| 1 | `orders` + `order_items` |
| 2 | Map in the repository (business meaning) **and** a safety net in the global handler (infrastructure and class fallback) |
| 3 | DB down returns **503** |
| 4 | `age` is required, between 1 and 149 |
| 5 | Migrations not applied yet, so edit the three files directly, then migrate |

Consequences: S2 is final (`age INTEGER NOT NULL`, `users_age_check CHECK (age BETWEEN 1 AND 149)`, same bounds in
zod). S7 is final: `orders` loses `product_id`, `quantity` and the single-product idea; a new `order_items` table holds
the lines with a `unit_price` snapshot. The order-items migration needs its own folder `db/migration/order_items/`
and must have a later timestamp than `orders` (it references `orders` and `products`).
