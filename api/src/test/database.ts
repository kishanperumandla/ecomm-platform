import { env } from "../config/envSchema.js";
import { pool } from "../db.js";

// Refuses to continue unless the database name ends with "_test".
// It takes the name as a parameter (and does not read `env` itself) so that a test can try it with different names.
// IF THIS CHECK WERE MISSING: one wrong DB_NAME value in the test settings would make resetDatabase() delete the data of
// your development database.
export function assertTestDatabase(databaseName: string): void {
  if (!databaseName.endsWith("_test")) {
    throw new Error(`Refusing to run: the database "${databaseName}" does not end with "_test".`);
  }
}

// Deletes all rows of all application tables, so that every test starts from an empty database.
// - TRUNCATE removes all rows of a table at once, faster than DELETE.
// - All five tables are listed in ONE statement. Some tables point at others with foreign keys (orders point at users), and
//   TRUNCATE refuses to empty a table that another table points at unless both are emptied together (or CASCADE is used).
// - RESTART IDENTITY sets the id counters back to 1, so the first user of every test has id 1, the first product has id 1, and
//   so on. IF IT WERE MISSING: ids would keep growing between tests, and a test that expects id 1 would fail depending on the
//   order the tests ran in.
// - CASCADE also empties any table that points at the listed ones (a safety net if a table is missing from the list).
// - `flyway_schema_history` is NOT in the list. It records which migrations were applied. IF IT WERE EMPTIED: Flyway would try
//   to apply every migration again the next time and fail, because the tables already exist.
// IF A NEW TABLE IS ADDED LATER AND NOT ADDED TO THIS LIST: its rows would stay between tests.
export async function resetDatabase(): Promise<void> {
  assertTestDatabase(env.DB_NAME);
  await pool.query("TRUNCATE order_items, orders, product_images, products, users RESTART IDENTITY CASCADE");
}
