import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import app from "../../app.js";
import { pool } from "../../db.js";
import { resetDatabase } from "../../test/database.js";
import { cookieFor, createOrder, createProduct, createUser, type TestUser } from "../../test/factories.js";

// Every test starts from the same situation (built in beforeEach):
//   - alice, bob (two customers) and an admin exist,
//   - there is one product with stock 3,
//   - alice has one PENDING order for 2 units of that product (so before the order the product had stock 5).
describe("order ownership", () => {
  let alice: TestUser;
  let bob: TestUser;
  let admin: TestUser;
  let productId: number;
  let aliceOrderId: number;

  beforeEach(async () => {
    await resetDatabase();
    alice = await createUser("alice@example.test");
    bob = await createUser("bob@example.test");
    admin = await createUser("admin@example.test", "admin");
    productId = await createProduct({ name: "Test shoe", price: 10, stock: 3 });
    aliceOrderId = await createOrder(alice.id, [{ productId, quantity: 2, unitPrice: 10 }]);
  });

  async function orderStatus(orderId: number) {
    const result = await pool.query("SELECT status FROM orders WHERE id = $1", [orderId]);
    return result.rows[0].status as string;
  }

  async function productStock(id: number) {
    const result = await pool.query("SELECT stock_quantity FROM products WHERE id = $1", [id]);
    return result.rows[0].stock_quantity as number;
  }

  // READING

  it("lets the owner read their own order", async () => {
    // This is the CONTROL test. If it failed, every "404 for someone else" test below could pass for the wrong reason
    // (for example because the cookie helper is broken and nobody can read anything).
    const response = await request(app).get(`/api/v1/orders/${aliceOrderId}`).set("Cookie", cookieFor(alice));

    expect(response.status).toBe(200);
    expect(response.body.order.id).toBe(aliceOrderId);
    expect(response.body.order.totalPrice).toBe(20);
    expect(response.body.order.items).toHaveLength(1);
  });

  it("answers 404 ORDER_NOT_FOUND when another customer asks for it", async () => {
    const response = await request(app).get(`/api/v1/orders/${aliceOrderId}`).set("Cookie", cookieFor(bob));

    // 404 and NOT 403, so bob cannot even learn that order number exists.
    expect(response.status).toBe(404);
    expect(response.body.code).toBe("ORDER_NOT_FOUND");
  });

  it("answers 404 for an admin too, because a role does not bypass ownership", async () => {
    const response = await request(app).get(`/api/v1/orders/${aliceOrderId}`).set("Cookie", cookieFor(admin));

    expect(response.status).toBe(404);
    expect(response.body.code).toBe("ORDER_NOT_FOUND");
  });

  it("does not list another customer's orders", async () => {
    const bobsList = await request(app).get("/api/v1/orders").set("Cookie", cookieFor(bob));
    expect(bobsList.status).toBe(200);
    expect(bobsList.body.total).toBe(0);
    expect(bobsList.body.data).toEqual([]);

    // Control: alice's own list does contain the order.
    const alicesList = await request(app).get("/api/v1/orders").set("Cookie", cookieFor(alice));
    expect(alicesList.body.total).toBe(1);
  });

  // CANCELLING

  it("does not let another customer cancel it, and changes nothing", async () => {
    const response = await request(app).post(`/api/v1/orders/${aliceOrderId}/cancel`).set("Cookie", cookieFor(bob));

    expect(response.status).toBe(404);
    expect(response.body.code).toBe("ORDER_NOT_FOUND");

    // The answer alone is not enough: also check the DATABASE. A bug could return 404 after it had already cancelled the
    // order and given the stock back.
    expect(await orderStatus(aliceOrderId)).toBe("pending");
    expect(await productStock(productId)).toBe(3);
  });

  it("lets the owner cancel it and gives the stock back", async () => {
    // Control for the test above.
    const response = await request(app).post(`/api/v1/orders/${aliceOrderId}/cancel`).set("Cookie", cookieFor(alice));

    expect(response.status).toBe(200);
    expect(response.body.order.status).toBe("cancelled");
    expect(await orderStatus(aliceOrderId)).toBe("cancelled");
    expect(await productStock(productId)).toBe(5); // 3 left + the 2 that were in the order
  });
});
