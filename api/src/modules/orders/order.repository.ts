import { query, type DbConnection } from "../../db.js";
import type { ListOrdersQuery, Order, OrderItem, OrderItemRow, OrderRow } from "./order.schemas.js";

// The columns of the `orders` table, written once. No `SELECT *`, so a column added to the table later does not appear in
// API responses by accident (the same practice as COLUMNS in product.repository.ts).
const ORDER_COLUMNS = "id, user_id, total_price, status, created_at, updated_at";

// Creates the order row and returns its new id.
// Inserted: user_id and idempotency_key. The other columns use their defaults: total_price = 0 (it is calculated at the end,
// by setOrderTotal) and status = 'pending'.
// `user_id` comes from the logged-in user (res.locals.user), never from the request body.
// IF THE CLIENT COULD CHOOSE user_id: anyone could place orders in someone else's name.
// `idempotencyKey` is optional. `?? null` stores NULL when the client sent no key (the driver rejects `undefined`).
// If the same user already has an order with this key, Postgres refuses the INSERT (constraint
// orders_user_id_idempotency_key_key), the transaction is rolled back, and pgErrors.ts turns it into IDEMPOTENCY_KEY_IN_USE.
export async function insertOrder(
  connection: DbConnection,
  userId: number,
  idempotencyKey: string | undefined,
): Promise<number> {
  const result = await connection.query<{ id: number }>(
    `INSERT INTO orders (user_id, idempotency_key) VALUES ($1, $2) RETURNING id`,
    [userId, idempotencyKey ?? null],
  );

  const row = result.rows[0];
  // An INSERT with RETURNING always gives one row back. This check is only for TypeScript, which types `rows[0]` as possibly
  // undefined (your tsconfig has noUncheckedIndexedAccess). It is the same pattern as in the other repositories.
  if (!row) throw new Error("INSERT INTO orders returned no row");
  return row.id;
}

// What takeStock returns: the product's current name and price, read in the same statement that reduced the stock.
// unitPrice stays a STRING (the text Postgres returns for NUMERIC) and is saved as it is. It is never turned into a
// JavaScript number on the way into the database, so no rounding can happen.
type TakenProduct = {
  name: string;
  unitPrice: string;
};

// Reduces the stock of one product by `quantity` and returns its name and price.
// It is ONE UPDATE statement with the stock check inside the WHERE clause:
//   - `stock_quantity >= $2`  -> only a product with enough stock is changed.
//   - `is_available = TRUE`   -> a hidden (soft-deleted) product cannot be bought.
// When no row matches, the UPDATE changes nothing and returns no row, and this function returns undefined.
//
// WHY ONE STATEMENT AND NOT "read the stock, check it in JavaScript, then update":
// two buyers can order the last item at the same moment. With separate read and update steps, both read "1 in stock",
// both pass the check, and both reduce the stock: it goes to -1 and you have sold an item you do not have.
// With one UPDATE, Postgres locks the product row while it changes it. The second buyer's UPDATE waits until the first
// transaction finishes, then looks at the row again with the new stock (0), the WHERE condition is false, and it changes nothing.
// (If both checks somehow failed, the database CHECK `products_stock_quantity_check` would still refuse a negative stock.)
export async function takeStock(
  connection: DbConnection,
  productId: number,
  quantity: number,
): Promise<TakenProduct | undefined> {
  const result = await connection.query<{ product_name: string; price: string }>(
    `UPDATE products
        SET stock_quantity = stock_quantity - $2
      WHERE id = $1 AND is_available = TRUE AND stock_quantity >= $2
      RETURNING product_name, price`,
    [productId, quantity],
  );

  const row = result.rows[0];
  if (!row) return undefined; // no row changed: the service finds out why with findProductStock
  return { name: row.product_name, unitPrice: row.price };
}

// What findProductStock returns: just enough to explain why takeStock found nothing.
type ProductStock = {
  name: string;
  stockQuantity: number;
  isAvailable: boolean;
};

// Called only AFTER takeStock returned undefined, to find out the reason:
//   - this function returns undefined       -> no product with this id exists
//   - isAvailable is false                  -> the product exists but is hidden
//   - otherwise                             -> the product is fine, so the stock was too low
// The service uses the answer to choose the error code and message.
// IF THIS FUNCTION DID NOT EXIST: every failure would say "not enough stock", even for a product id that does not exist.
export async function findProductStock(connection: DbConnection, productId: number): Promise<ProductStock | undefined> {
  const result = await connection.query<{ product_name: string; stock_quantity: number; is_available: boolean }>(
    `SELECT product_name, stock_quantity, is_available FROM products WHERE id = $1`,
    [productId],
  );

  const row = result.rows[0];
  if (!row) return undefined;
  return { name: row.product_name, stockQuantity: row.stock_quantity, isAvailable: row.is_available };
}

// Saves one line of the order. `unitPrice` is the price that takeStock just read from the products table. It is stored here as
// the SNAPSHOT: if the product's price changes next week, this old order still shows what the customer paid.
// IF THE PRICE WERE NOT STORED HERE (only product_id): changing a product's price would silently change the total of every
// past order that contains it.
export async function insertOrderItem(
  connection: DbConnection,
  line: { orderId: number; productId: number; quantity: number; unitPrice: string },
): Promise<void> {
  await connection.query(
    `INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES ($1, $2, $3, $4)`,
    [line.orderId, line.productId, line.quantity, line.unitPrice],
  );
}

// Calculates the order's total from the lines that were saved, writes it into the order, and returns the finished order.
// The addition (quantity * unit_price, summed) is done by Postgres on NUMERIC values, which are exact decimals.
// IF THE TOTAL WERE ADDED UP IN JAVASCRIPT: numbers like 0.1 + 0.2 give 0.30000000000000004, and prices would drift by
// fractions of a cent.
// `COALESCE(..., 0)`: SUM of no rows is NULL, and the column does not accept NULL. COALESCE replaces NULL with 0.
export async function setOrderTotal(connection: DbConnection, orderId: number): Promise<Order> {
  const result = await connection.query<OrderRow>(
    `UPDATE orders
        SET total_price = (SELECT COALESCE(SUM(quantity * unit_price), 0) FROM order_items WHERE order_id = $1)
      WHERE id = $1
      RETURNING ${ORDER_COLUMNS}`,
    [orderId],
  );

  const row = result.rows[0];
  if (!row) throw new Error("UPDATE orders returned no row");
  return toOrder(row);
}

// Finds one order, but only if it belongs to this user, and LOCKS its row until the transaction ends.
// `FOR UPDATE` makes any other transaction that tries to read the same row with FOR UPDATE or to change it wait here.
// IF THE LOCK WERE MISSING: two cancel requests at the same moment would both read status "pending", both give the stock
// back, and the stock would increase twice for one order.
// `AND user_id = $2` is the ownership rule again: an order of another user is simply not found.
export async function lockOrderForUser(
  connection: DbConnection,
  orderId: number,
  userId: number,
): Promise<Order | undefined> {
  const result = await connection.query<OrderRow>(
    `SELECT ${ORDER_COLUMNS} FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE`,
    [orderId, userId],
  );
  const row = result.rows[0];
  return row ? toOrder(row) : undefined;
}

// Adds the quantity of every line of the order back to its product's stock, in ONE statement.
// `FROM order_items AS oi WHERE oi.order_id = $1 AND p.id = oi.product_id` pairs each product with its line in this order.
// The names `p` and `oi` are short aliases: they let the SET clause say which table each column comes from.
// It works for any number of lines, and it does not need the order's products to be available: a hidden product still gets
// its stock back.
// An order cannot contain the same product twice (createOrderSchema rejects that), so each product is updated exactly once.
export async function restoreStockForOrder(connection: DbConnection, orderId: number): Promise<void> {
  await connection.query(
    `UPDATE products AS p
        SET stock_quantity = p.stock_quantity + oi.quantity
       FROM order_items AS oi
      WHERE oi.order_id = $1 AND p.id = oi.product_id`,
    [orderId],
  );
}

// Sets the order's status to 'cancelled' and returns the updated order.
// `updated_at` is refreshed by the database trigger, so it is not set here.
export async function markOrderCancelled(connection: DbConnection, orderId: number): Promise<Order> {
  const result = await connection.query<OrderRow>(
    `UPDATE orders SET status = 'cancelled' WHERE id = $1 RETURNING ${ORDER_COLUMNS}`,
    [orderId],
  );
  const row = result.rows[0];
  if (!row) throw new Error("UPDATE orders returned no row");
  return toOrder(row);
}

// One page of ONE user's orders, newest first, plus the total number of matching orders (so the frontend can show "page 2 of 5").
// The same structure as findProducts in product.repository.ts.
export async function findOrdersByUser(userId: number, { limit, offset, status }: ListOrdersQuery) {
  // `user_id = $1` is ALWAYS in the WHERE clause. IF IT WERE MISSING: every user would see every user's orders.
  const conditions: string[] = ["user_id = $1"];
  const values: unknown[] = [userId];

  // The status filter is only added when the client asked for one. The user's text never goes into the SQL string itself, only
  // into `values` ($2, $3 ...). IF THE STATUS WERE PASTED INTO THE STRING: SQL injection.
  if (status !== undefined) {
    values.push(status);
    conditions.push(`status = $${values.length}`);
  }

  const where = `WHERE ${conditions.join(" AND ")}`;

  // ORDER BY id DESC: newest first. Paging needs a stable order. IF IT WERE MISSING: Postgres may return the rows in a
  // different order on each request, so page 2 could repeat or skip orders.
  const listSql = `SELECT ${ORDER_COLUMNS} FROM orders ${where} ORDER BY id DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`;
  // `::int` turns the bigint that COUNT returns (a string like "3" in JavaScript) into a number.
  const countSql = `SELECT COUNT(*)::int AS total FROM orders ${where}`;

  // The two queries do not depend on each other, so they run at the same time.
  const [rows, count] = await Promise.all([
    query<OrderRow>(listSql, [...values, limit, offset], { operation: "read" }),
    query<{ total: number }>(countSql, values, { operation: "read" }),
  ]);

  return { items: rows.rows.map(toOrder), total: count.rows[0]?.total ?? 0 };
}

// One order, but only if it belongs to this user. Returns undefined when there is no such order OR it belongs to someone else;
// the service cannot tell the two cases apart, and that is intended.
export async function findOrderForUser(orderId: number, userId: number): Promise<Order | undefined> {
  const result = await query<OrderRow>(
    `SELECT ${ORDER_COLUMNS} FROM orders WHERE id = $1 AND user_id = $2`,
    [orderId, userId],
    { operation: "read" },
  );
  const row = result.rows[0];
  return row ? toOrder(row) : undefined;
}

// The order this user already created with this Idempotency-Key, or undefined if there is none.
// Both columns are in the WHERE clause: the key is only unique PER USER, so another user's order with the same key text must
// never be returned. IF `user_id` WERE MISSING: user A could send user B's key and receive B's order.
// It uses the normal query() because it runs before the transaction starts.
export async function findOrderByIdempotencyKey(userId: number, idempotencyKey: string): Promise<Order | undefined> {
  const result = await query<OrderRow>(
    `SELECT ${ORDER_COLUMNS} FROM orders WHERE user_id = $1 AND idempotency_key = $2`,
    [userId, idempotencyKey],
    { operation: "read" },
  );
  const row = result.rows[0];
  return row ? toOrder(row) : undefined;
}

// The lines of one order, with each product's CURRENT name (the JOIN reads it from the products table).
// This function does NOT check ownership. It must only be called after findOrderForUser has confirmed the order belongs to
// the user (the service does that).
// `unit_price` comes from order_items (the price at purchase time), NOT from products, so old orders keep their original prices.
export async function findOrderItems(orderId: number): Promise<OrderItem[]> {
  const result = await query<OrderItemRow>(
    `SELECT oi.product_id, p.product_name, oi.quantity, oi.unit_price
       FROM order_items oi
       JOIN products p ON p.id = oi.product_id
      WHERE oi.order_id = $1
      ORDER BY oi.id`,
    [orderId],
    { operation: "read" },
  );
  return result.rows.map((row) => ({
    productId: row.product_id,
    productName: row.product_name,
    quantity: row.quantity,
    unitPrice: Number(row.unit_price),
  }));
}

// Converts a database row (snake_case names, total_price as text) into the shape the API uses (camelCase, number).
// It is exported because the functions that read orders in step 7 need it too.
export function toOrder(row: OrderRow): Order {
  return {
    id: row.id,
    status: row.status,
    totalPrice: Number(row.total_price), // "99.98" -> 99.98. It is only converted for the response; the total was added in SQL.
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
