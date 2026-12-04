import { query } from "../../db.js";
import { AppError } from "../../middlewares/app-errors/app.errors.js";
import type { CreateProductInput, PatchProductInput, Product, ProductRow } from "./product.schemas.js";

// Column list in ONE place, never `SELECT *`. IF `SELECT *` WERE USED: a column added later (cost price, supplier notes)
// would start leaking to every public response.
const COLUMNS = "id, product_name, product_description, price, stock_quantity, is_available, created_at, updated_at";

// LIST: returns one page AND the total, so the frontend can draw "page 2 of 7".
export async function findProducts({ limit, offset, q }: { limit: number; offset: number; q?: string | undefined }) {
  // The WHERE is built from fixed text pieces; user text is NEVER pasted into the SQL, only passed as $n values.
  // IF USER TEXT WERE CONCATENATED INTO THE STRING: SQL injection.
  const conditions: string[] = ["is_available = TRUE"]; // public listing hides soft-deleted products
  const values: unknown[] = [];

  if (q !== undefined) {
    // Escape the characters ILIKE treats as wildcards (\ % _). IF NOT ESCAPED: searching "50%" matches everything starting
    // with 50, and "_" matches any single character.
    const escaped = q.replace(/[\\%_]/g, "\\$&");
    values.push(`%${escaped}%`);
    conditions.push(`product_name ILIKE $${values.length}`);
  }

  const where = `WHERE ${conditions.join(" AND ")}`;

  // ORDER BY id: paging needs a STABLE order. IF OMITTED: Postgres may return rows in a different order on each request,
  // so page 2 could repeat or skip products.
  const listSql = `SELECT ${COLUMNS} FROM products ${where} ORDER BY id LIMIT $${values.length + 1} OFFSET $${values.length + 2}`;
  // COUNT(*) comes back as a bigint, which `pg` returns as a STRING. `::int` converts it. IF OMITTED: total would be "42".
  const countSql = `SELECT COUNT(*)::int AS total FROM products ${where}`;

  // Both queries are independent, so run them at the same time.
  const [rows, count] = await Promise.all([
    query<ProductRow>(listSql, [...values, limit, offset], { operation: "read" }),
    query<{ total: number }>(countSql, values, { operation: "read" }),
  ]);

  return { items: rows.rows.map(toProduct), total: count.rows[0]?.total ?? 0 };
}

// PUBLIC single read: an unavailable product looks exactly like a missing one (404), so deleted items aren't discoverable.
export async function findAvailableProductById(id: number): Promise<Product | undefined> {
  const result = await query<ProductRow>(
    `SELECT ${COLUMNS} FROM products WHERE id = $1 AND is_available = TRUE`,
    [id],
    {
      operation: "read",
    },
  );
  const row = result.rows[0];
  return row ? toProduct(row) : undefined;
}

export async function insertProduct(input: CreateProductInput): Promise<Product> {
  const result = await query<ProductRow>(
    `INSERT INTO products (product_name, product_description, price, stock_quantity)
     VALUES ($1, $2, $3, $4)
     RETURNING ${COLUMNS}`,
    // `?? null`: a missing description is stored as NULL. IF OMITTED: `undefined` is rejected by the driver.
    [input.name, input.description ?? null, input.price, input.stockQuantity],
    { operation: "create" },
  );
  const row = result.rows[0];
  if (!row) throw new Error("INSERT INTO products returned no row"); // same pattern as the user repository
  return toProduct(row);
}

// WHITELIST: the ONLY fields a client may change, mapped to the real column. The loop below reads THIS table, never the
// request's keys. IF THE SET CLAUSE WERE BUILT FROM REQUEST KEYS: a client could send { "created_at": ... } or a column
// you never meant to expose, and it would be updated.
const UPDATABLE_COLUMNS = {
  name: "product_name",
  description: "product_description",
  price: "price",
  stockQuantity: "stock_quantity",
  isAvailable: "is_available",
} as const;

export async function updateProductById(id: number, changes: PatchProductInput): Promise<Product | undefined> {
  const assignments: string[] = [];
  const values: unknown[] = [];

  for (const [field, column] of Object.entries(UPDATABLE_COLUMNS)) {
    const value = changes[field as keyof PatchProductInput];
    if (value === undefined) continue; // not sent = leave the column alone
    values.push(value);
    assignments.push(`${column} = $${values.length}`);
  }

  // The schema already rejects an empty PATCH; this is the second lock.
  // IF NEITHER EXISTED: `SET  WHERE` is a syntax error (a 500).
  if (assignments.length === 0) throw AppError.badRequest("BAD_REQUEST", "Send at least one field to update");

  values.push(id);
  // No `updated_at = NOW()`: the database trigger already does it. IF WE ALSO SET IT: two places own one rule.
  const result = await query<ProductRow>(
    `UPDATE products SET ${assignments.join(", ")} WHERE id = $${values.length} RETURNING ${COLUMNS}`,
    values,
    { operation: "update" },
  );
  const row = result.rows[0];
  return row ? toProduct(row) : undefined; // undefined = no such product; the service turns it into a 404
}

// SOFT DELETE: hide the product, keep the row (orders will still point at it).
// IF THIS WERE `DELETE FROM`: a product that appears in an order would be blocked (or erase history) once orders exist.
export async function deleteProductById(id: number): Promise<boolean> {
  const result = await query(`UPDATE products SET is_available = FALSE WHERE id = $1`, [id], { operation: "delete" });
  return (result.rowCount ?? 0) > 0;
}

function toProduct(row: ProductRow): Product {
  return {
    id: row.id,
    name: row.product_name,
    description: row.product_description,
    price: Number(row.price), // "19.99" -> 19.99. Totals are computed in SQL in Stage 6, so no float money math happens.
    stockQuantity: row.stock_quantity,
    isAvailable: row.is_available,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
