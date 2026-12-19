import { pool } from "../db.js";
import { AUTH_COOKIE_NAME } from "../modules/auth/cookie.js";
import { signToken } from "../modules/auth/token.js";
import type { UserRole } from "../modules/user/user.schemas.js";

// The few facts about a test user that tests need.
export type TestUser = {
  id: number;
  email: string;
  role: UserRole;
};

// Inserts a user straight into the database and returns it.
// The password hash is a fixed fake text: tests that use this helper never log in with a password, they use cookieFor() below.
// The role is the only thing a test usually wants to choose, so it is the optional second parameter.
export async function createUser(email: string, role: UserRole = "customer"): Promise<TestUser> {
  const result = await pool.query(
    `INSERT INTO users (first_name, last_name, email, age, role, password_hashed)
     VALUES ('Test', 'User', $1, 30, $2, 'not-a-real-hash')
     RETURNING id`,
    [email, role],
  );
  return { id: result.rows[0].id as number, email, role };
}

// Builds the value of the `Cookie` request header that makes the app treat the request as coming from this user.
// It signs a real login token with the same signToken() function the app uses when a user logs in, so requireAuth accepts it
// exactly as it accepts a real login. Format of a Cookie header: "name=value".
// WHY NOT CALL POST /auth/login IN EVERY TEST: login needs a real password hash (slow bcrypt work), and the login route is rate
// limited (10 failed attempts per 15 minutes, and 5 registrations), so a larger test suite would start receiving 429 answers.
export function cookieFor(user: TestUser): string {
  return `${AUTH_COOKIE_NAME}=${signToken(user)}`;
}

// Inserts a product and returns its id. `stock` is the stock the product has at the moment the test starts.
export async function createProduct(input: { name: string; price: number; stock: number }): Promise<number> {
  const result = await pool.query(
    `INSERT INTO products (product_name, price, stock_quantity) VALUES ($1, $2, $3) RETURNING id`,
    [input.name, input.price, input.stock],
  );
  return result.rows[0].id as number;
}

// Inserts an order with its lines and returns the order id. The total is added up here from the lines.
// IT DOES NOT CHANGE ANY PRODUCT'S STOCK. The test decides the stock when it creates the product, so a test that wants
// "2 were ordered out of 5" creates the product with stock 3.
// WHY THE ORDER IS INSERTED WITH SQL AND NOT WITH POST /orders: a test about ownership must not fail because order creation is
// broken. Each test checks one thing, and its setup uses the simplest way that cannot fail for that reason.
export async function createOrder(
  userId: number,
  lines: { productId: number; quantity: number; unitPrice: number }[],
): Promise<number> {
  const total = lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0);
  const order = await pool.query(`INSERT INTO orders (user_id, total_price) VALUES ($1, $2) RETURNING id`, [
    userId,
    total,
  ]);
  const orderId = order.rows[0].id as number;

  for (const line of lines) {
    await pool.query(`INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES ($1, $2, $3, $4)`, [
      orderId,
      line.productId,
      line.quantity,
      line.unitPrice,
    ]);
  }
  return orderId;
}
