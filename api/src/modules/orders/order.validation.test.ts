import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import app from "../../app.js";
import { pool } from "../../db.js";
import { resetDatabase } from "../../test/database.js";
import { cookieFor, createUser, type TestUser } from "../../test/factories.js";

// These tests send input that the order schemas must refuse. The request must stop at validation: answer 400 and name the
// wrong field, BEFORE any product is read and before any order is created. No products are needed, because validation
// runs first.
describe("order input validation", () => {
  let alice: TestUser;

  beforeEach(async () => {
    await resetDatabase();
    alice = await createUser("alice@example.test");
  });

  function postOrder(body: unknown) {
    return request(app)
      .post("/api/v1/orders")
      .set("Cookie", cookieFor(alice))
      .send(body as object);
  }

  // 21 lines, each for a different product, to go over the limit of 20.
  const twentyOneItems = Array.from({ length: 21 }, (_, index) => ({ productId: index + 1, quantity: 1 }));

  // `field` is the path of the wrong value inside the body: "items.0.quantity" means the quantity of the first item.
  it.each([
    { name: "a body without items", body: {}, field: "items" },
    { name: "an empty items list", body: { items: [] }, field: "items" },
    { name: "items that is not a list", body: { items: "shoes" }, field: "items" },
    { name: "more than 20 items", body: { items: twentyOneItems }, field: "items" },
    { name: "a quantity of 0", body: { items: [{ productId: 1, quantity: 0 }] }, field: "items.0.quantity" },
    { name: "a quantity of 101", body: { items: [{ productId: 1, quantity: 101 }] }, field: "items.0.quantity" },
    { name: "a quantity with decimals", body: { items: [{ productId: 1, quantity: 1.5 }] }, field: "items.0.quantity" },
    { name: "a negative quantity", body: { items: [{ productId: 1, quantity: -2 }] }, field: "items.0.quantity" },
    { name: "a missing quantity", body: { items: [{ productId: 1 }] }, field: "items.0.quantity" },
    {
      name: "a productId that is text",
      body: { items: [{ productId: "abc", quantity: 1 }] },
      field: "items.0.productId",
    },
  ])("answers 400 for $name and names the field $field", async ({ body, field }) => {
    const response = await postOrder(body);

    expect(response.status).toBe(400);
    expect(response.body.code).toBe("BAD_REQUEST");
    // `details` is a list of { field, message }. At least one entry must point at the wrong field.
    const fields = response.body.details.map((detail: { field: string }) => detail.field);
    expect(fields).toContain(field);
  });

  it("answers 400 when the same product appears twice", async () => {
    const response = await postOrder({
      items: [
        { productId: 1, quantity: 1 },
        { productId: 1, quantity: 2 },
      ],
    });

    expect(response.status).toBe(400);
    expect(response.body.code).toBe("BAD_REQUEST");
  });

  it("answers 400 for an Idempotency-Key with characters that are not allowed", async () => {
    const response = await request(app)
      .post("/api/v1/orders")
      .set("Cookie", cookieFor(alice))
      .set("Idempotency-Key", "has spaces and !")
      .send({ items: [{ productId: 1, quantity: 1 }] });

    expect(response.status).toBe(400);
    const fields = response.body.details.map((detail: { field: string }) => detail.field);
    expect(fields).toContain("idempotency-key");
  });

  it("answers 400 for an order id in the URL that is not a number", async () => {
    const response = await request(app).get("/api/v1/orders/abc").set("Cookie", cookieFor(alice));

    expect(response.status).toBe(400);
    expect(response.body.code).toBe("BAD_REQUEST");
  });

  it("answers 400 for a list limit above 100", async () => {
    const response = await request(app).get("/api/v1/orders?limit=1000").set("Cookie", cookieFor(alice));

    expect(response.status).toBe(400);
  });

  it("answers 400 for a status filter that does not exist", async () => {
    const response = await request(app).get("/api/v1/orders?status=bogus").set("Cookie", cookieFor(alice));

    expect(response.status).toBe(400);
  });

  it("creates no order when the input is refused", async () => {
    await postOrder({ items: [{ productId: 1, quantity: 0 }] });

    const result = await pool.query("SELECT COUNT(*)::int AS total FROM orders");
    expect(result.rows[0].total).toBe(0);
  });
});
