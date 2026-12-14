# Orders

How orders are created, read and cancelled. Written 2026-12-12, after the orders module was built and tested with `curl` against
the real database.

## What the module does

A logged-in user (any role) can place an order, list their own orders, open one of them, and cancel it while it is `pending`.
Admin-only order management (all users' orders, changing status to `paid` or `shipped`) does not exist yet.

| Request | Meaning |
|---|---|
| `POST /api/v1/orders` | Place an order. Body: `{ "items": [{ "productId": 4, "quantity": 2 }] }`. Optional header `Idempotency-Key` (see below). Answers 201 with the order and its lines. |
| `GET /api/v1/orders` | The logged-in user's orders, newest first. Query: `limit` (1 to 100, default 20), `offset`, `status`. Answers `{ data, total, limit, offset }`. The list items have no lines. |
| `GET /api/v1/orders/:id` | One of the user's orders with its lines. |
| `POST /api/v1/orders/:id/cancel` | Cancels a `pending` order and gives its stock back. |

All four need the login cookie (`requireAuth`). There is no `requireRole`.

## The three rules behind the design

1. **The client never sends a price.** The body only has product ids and quantities. The server reads each price from `products` and
   saves it in `order_items.unit_price` (the price at purchase time). A `price` field in the body is removed by zod. If a product's
   price changes later, old orders keep what was paid.
2. **Several tables change, and either all changes happen or none.** Placing and cancelling an order each run in one database
   transaction (`withTransaction` in `api/src/db.ts`).
3. **Every order query includes the user id** (`WHERE id = $1 AND user_id = $2`). The user id comes from the login cookie, never from
   the request. Another user's order is answered with 404 (`ORDER_NOT_FOUND`), the same as a missing one, so order ids cannot be probed.

## Placing an order (`createOrder` in `order.services.ts`)

Inside one transaction, for the products sorted by `productId`:

1. `insertOrder`: creates the `orders` row (status `pending`, total 0).
2. For each product, `takeStock` runs a single statement:
   `UPDATE products SET stock_quantity = stock_quantity - $2 WHERE id = $1 AND is_available = TRUE AND stock_quantity >= $2 RETURNING product_name, price`.
   The stock check and the reduction are one statement, so two buyers cannot both take the last item: Postgres locks the row, and the
   second statement re-reads the new stock and matches nothing.
   - If no row changed, `findProductStock` finds out why: the product does not exist or is hidden (`PRODUCT_NOT_AVAILABLE`), or the
     stock is too low (`INSUFFICIENT_STOCK`). Either error is thrown, and the transaction is rolled back completely (the order row
     and the stock taken for earlier products).
   - Otherwise `insertOrderItem` saves the line with the price just read.
3. `setOrderTotal`: Postgres adds up `quantity * unit_price` (exact decimals), writes the total and returns the order.

Why sorted by `productId`: the UPDATE locks each product row until the transaction ends. If buyer A orders products 1 then 2 and
buyer B orders 2 then 1, they can wait for each other forever (a deadlock). One fixed order removes that. Postgres would cancel one
of them with error `40P01`, which `transportErrors.ts` already maps to 503 (safe to retry).

Validation (`createOrderSchema`): 1 to 20 items, quantity 1 to 100, whole numbers, the same product only once.

## Idempotency key (`POST /orders`)

A double click or a network retry must not create two orders. The client may send the header `Idempotency-Key: <value>` (1 to 100
characters: letters, digits, `- _ : .`; a UUID is the usual choice). It uses one fresh value per order it means to place, and the
same value when it retries that order. Without the header, nothing changes.

- Database: column `orders.idempotency_key` (nullable) and the constraint `orders_user_id_idempotency_key_key UNIQUE (user_id,
  idempotency_key)`. The key is unique per user, and any number of orders without a key is allowed (NULLs do not clash).
  Migration: `db/migration/orders/V20261212120000__add_orders_idempotency_key.sql`.
- First request with a key: the order is created as usual and the key is saved with it. Status 201.
- Same key again with the same items: nothing is created and no stock is taken. The first request's order is returned with status
  200 and the header `Idempotent-Replayed: true`.
- Same key with different items: `IDEMPOTENCY_KEY_REUSED` (422). Returning the old order would hide that the new items were not ordered.
- Two requests with the same key at the same moment: both find no order, both try to insert, and the unique constraint rejects the
  second. Its transaction is rolled back (stock restored) and it answers `IDEMPOTENCY_KEY_IN_USE` (409). A retry then gets the first
  order back.
- The header is validated by `createOrderHeadersSchema`, through a new `headers` option of the `validate` middleware.
- How "same items" is decided: the saved lines (in ascending `productId` order) are compared with the requested lines (sorted the same
  way), product by product and quantity by quantity.
- Keys are never deleted. A key stays tied to its order for as long as the order exists.

## Cancelling (`cancelMyOrder`)

In one transaction: `lockOrderForUser` (`SELECT ... FOR UPDATE`, only for the owner), a check that the status is `pending`
(otherwise `ORDER_INVALID_STATE`), `restoreStockForOrder` (one UPDATE that adds each line's quantity back), `markOrderCancelled`.
The row lock matters: two cancel requests at the same time would otherwise both see `pending` and both give the stock back.

The route is `POST .../cancel`, not `PATCH /orders/:id` from the roadmap: cancelling is an action with side effects, and it has no body.

## The transaction helper

`withTransaction(work, context)` in `api/src/db.ts` takes one connection from the pool, runs `BEGIN`, calls `work(connection)`, then
`COMMIT`, or `ROLLBACK` if anything was thrown, and always releases the connection. An `AppError` thrown inside `work` is thrown
again unchanged; any other error goes through the usual translation (`toAppError`), once. Repository functions that run inside a
transaction take `connection: DbConnection` and call `connection.query(...)`; single statements still use `query(...)`.

## Code map

- `order.schemas.ts`: statuses, zod schemas, row types, response types.
- `order.repository.ts`: SQL only. Transaction functions take `connection`; read functions use `query`.
- `order.services.ts`: the rules (`createOrder`, `listMyOrders`, `getMyOrder`, `cancelMyOrder`).
- `order.controller.ts`, `order.routes.ts`: HTTP only. Mounted at `/api/v1/orders` in `app.ts`.
- Error codes added: `PRODUCT_NOT_AVAILABLE`, `ORDER_NOT_FOUND`, `ORDER_INVALID_STATE`, `IDEMPOTENCY_KEY_REUSED`,
  `IDEMPOTENCY_KEY_IN_USE` (see `error-codes.md`);
  `INSUFFICIENT_STOCK` is now also produced by the service.

## What was tested (curl, real database)

Successful order (total and stock correct); a failing second line rolled back the order row and the first line's stock; a client
`price` was ignored; empty list, repeated product, quantity 0 and an unknown product were rejected; 15 failed orders did not use up
the connection pool; two simultaneous orders for the last item gave one 201 and one 422 with stock 0; ownership (another user gets
404 and an empty list); list paging and status filter; cancel by the owner, by another user (404), twice (422), unknown id, no cookie.
Idempotency key: first request 201; the same key and items again 200 with `Idempotent-Replayed: true`, the same order id and no extra
stock taken; the same key with other items `IDEMPOTENCY_KEY_REUSED`; the same key text from another user creates a separate order;
an invalid key is rejected; 10 simultaneous requests with one key gave exactly one order and one unit of stock taken, with the other
requests answered 200 (replay) or 409 `IDEMPOTENCY_KEY_IN_USE` (3 rounds).

## Known gaps (not done yet)

- **The idempotency key is optional.** A client that does not send it gets no protection against a double click.
- **No admin side:** no listing of all orders, no way to move an order to `paid`, `shipped` or `delivered`. Those statuses exist in the
  database check but nothing sets them.
- **No payment.** Placing an order only reserves stock.
- **No date-range filter** on the list, only `status`.
- **Index:** `idx_orders_user_id` covers `WHERE user_id = $1`, but `ORDER BY id DESC` still sorts. An index on `(user_id, id)` would
  serve the list query directly. It does not matter at this data size.
- **Product name in order lines is the current name** (read by a JOIN), not a snapshot. Only the price is snapshotted.
- **Pending orders never expire**, so reserved stock stays reserved until the user cancels.
- **No automated tests** for this module; it was verified with `curl` only.
