import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import app from "../../app.js";
import { pool } from "../../db.js";
import { resetDatabase } from "../../test/database.js";
import { cookieFor, createProduct, createUser, type TestUser } from "../../test/factories.js";

// Starting situation for every test: one customer (alice) and no orders.
// Each test creates the products it needs, because each test needs a different stock.
describe("creating an order", () => {
  let alice: TestUser;

  beforeEach(async () => {
    await resetDatabase();
    alice = await createUser("alice@example.test");
  });

  async function productStock(id: number) {
    const result = await pool.query("SELECT stock_quantity FROM products WHERE id = $1", [id]);
    return result.rows[0].stock_quantity as number;
  }

  async function countOrders() {
    const result = await pool.query("SELECT COUNT(*)::int AS total FROM orders");
    return result.rows[0].total as number;
  }

  function placeOrder(items: { productId: number; quantity: number }[], idempotencyKey?: string) {
    const call = request(app).post("/api/v1/orders").set("Cookie", cookieFor(alice));
    if (idempotencyKey) call.set("Idempotency-Key", idempotencyKey);
    return call.send({ items });
  }

  it("creates the order, takes the stock and adds up the total", async () => {
    const shoe = await createProduct({ name: "Shoe", price: 10, stock: 5 });
    const hat = await createProduct({ name: "Hat", price: 2.5, stock: 5 });

    const response = await placeOrder([
      { productId: shoe, quantity: 2 },
      { productId: hat, quantity: 4 },
    ]);

    expect(response.status).toBe(201);
    expect(response.body.order.status).toBe("pending");
    expect(response.body.order.totalPrice).toBe(30); // 2 * 10 + 4 * 2.5
    expect(response.body.order.items).toHaveLength(2);
    expect(await productStock(shoe)).toBe(3);
    expect(await productStock(hat)).toBe(1);
  });

  it("saves nothing when the SECOND product has too little stock (rollback)", async () => {
    const shoe = await createProduct({ name: "Shoe", price: 10, stock: 5 });
    const hat = await createProduct({ name: "Hat", price: 2.5, stock: 1 });

    const response = await placeOrder([
      { productId: shoe, quantity: 2 },
      { productId: hat, quantity: 4 },
    ]);

    expect(response.status).toBe(422);
    expect(response.body.code).toBe("INSUFFICIENT_STOCK");
    // The shoe line was handled BEFORE the hat line failed. The rollback must have given its stock back.
    expect(await productStock(shoe)).toBe(5);
    expect(await productStock(hat)).toBe(1);
    expect(await countOrders()).toBe(0);
  });

  it("refuses a product that is not available, with the same code as an unknown product", async () => {
    const hidden = await createProduct({ name: "Hidden", price: 10, stock: 5 });
    await pool.query("UPDATE products SET is_available = FALSE WHERE id = $1", [hidden]);

    const hiddenResponse = await placeOrder([{ productId: hidden, quantity: 1 }]);
    const unknownResponse = await placeOrder([{ productId: 99999, quantity: 1 }]);

    expect(hiddenResponse.status).toBe(422);
    expect(hiddenResponse.body.code).toBe("PRODUCT_NOT_AVAILABLE");
    expect(unknownResponse.status).toBe(422);
    expect(unknownResponse.body.code).toBe("PRODUCT_NOT_AVAILABLE");
    expect(await countOrders()).toBe(0);
  });

  it("ignores a price sent by the client", async () => {
    const shoe = await createProduct({ name: "Shoe", price: 10, stock: 5 });

    const response = await request(app)
      .post("/api/v1/orders")
      .set("Cookie", cookieFor(alice))
      .send({ items: [{ productId: shoe, quantity: 1, price: 0.01 }] });

    expect(response.status).toBe(201);
    expect(response.body.order.totalPrice).toBe(10);
  });

  it("lets only one of two simultaneous orders get the last item", async () => {
    const bob = await createUser("bob@example.test");
    const lastShoe = await createProduct({ name: "Last shoe", price: 10, stock: 1 });

    // Both requests are started before either is awaited, so they run at the same time.
    const aliceRequest = placeOrder([{ productId: lastShoe, quantity: 1 }]);
    const bobRequest = request(app)
      .post("/api/v1/orders")
      .set("Cookie", cookieFor(bob))
      .send({ items: [{ productId: lastShoe, quantity: 1 }] });
    const [first, second] = await Promise.all([aliceRequest, bobRequest]);

    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([201, 422]);
    expect(await productStock(lastShoe)).toBe(0);
    expect(await countOrders()).toBe(1);
  });

  it("creates only one order when the same Idempotency-Key is sent twice", async () => {
    const shoe = await createProduct({ name: "Shoe", price: 10, stock: 5 });

    const first = await placeOrder([{ productId: shoe, quantity: 2 }], "key-1");
    const second = await placeOrder([{ productId: shoe, quantity: 2 }], "key-1");

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.headers["idempotent-replayed"]).toBe("true");
    expect(second.body.order.id).toBe(first.body.order.id);
    expect(await productStock(shoe)).toBe(3); // taken once, not twice
    expect(await countOrders()).toBe(1);
  });

  it("refuses the same Idempotency-Key for a different order", async () => {
    const shoe = await createProduct({ name: "Shoe", price: 10, stock: 5 });

    await placeOrder([{ productId: shoe, quantity: 2 }], "key-1");
    const second = await placeOrder([{ productId: shoe, quantity: 3 }], "key-1");

    expect(second.status).toBe(422);
    expect(second.body.code).toBe("IDEMPOTENCY_KEY_REUSED");
    expect(await productStock(shoe)).toBe(3);
    expect(await countOrders()).toBe(1);
  });
});
