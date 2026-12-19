import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import app from "../../app.js";
import { pool } from "../../db.js";
import { resetDatabase } from "../../test/database.js";
import { cookieFor, createProduct, createUser, type TestUser } from "../../test/factories.js";

async function readProductRow(id: number) {
  const result = await pool.query("SELECT * FROM products WHERE id = $1", [id]);
  return result.rows[0];
}

describe("public product routes (no login needed)", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("lists products in id order with total, limit and offset", async () => {
    await createProduct({ name: "Shoe", price: 19.99, stock: 5 });
    await createProduct({ name: "Hat", price: 5, stock: 2 });

    const response = await request(app).get("/api/v1/products");

    expect(response.status).toBe(200);
    expect(response.body.total).toBe(2);
    expect(response.body.limit).toBe(20); // the default
    expect(response.body.offset).toBe(0);
    expect(response.body.data.map((product: { name: string }) => product.name)).toEqual(["Shoe", "Hat"]);
    // The database returns NUMERIC as text ("19.99"). The API must send a number.
    expect(response.body.data[0].price).toBe(19.99);
  });

  it("does not list a product that was removed", async () => {
    await createProduct({ name: "Shoe", price: 10, stock: 5 });
    const hidden = await createProduct({ name: "Old hat", price: 10, stock: 5 });
    await pool.query("UPDATE products SET is_available = FALSE WHERE id = $1", [hidden]);

    const response = await request(app).get("/api/v1/products");

    expect(response.body.total).toBe(1);
    expect(response.body.data[0].name).toBe("Shoe");
  });

  it("pages with limit and offset, and total still counts every product", async () => {
    for (const name of ["A", "B", "C", "D", "E"]) {
      await createProduct({ name, price: 1, stock: 1 });
    }

    const response = await request(app).get("/api/v1/products?limit=2&offset=2");

    expect(response.body.total).toBe(5);
    expect(response.body.data.map((product: { name: string }) => product.name)).toEqual(["C", "D"]);
  });

  it("searches the name without caring about capital letters", async () => {
    await createProduct({ name: "Running Shoe", price: 10, stock: 1 });
    await createProduct({ name: "Hat", price: 10, stock: 1 });

    const response = await request(app).get("/api/v1/products?q=SHOE");

    expect(response.body.total).toBe(1);
    expect(response.body.data[0].name).toBe("Running Shoe");
  });

  it("treats % in the search text as a normal character, not as a wildcard", async () => {
    await createProduct({ name: "50% off hat", price: 10, stock: 1 });
    await createProduct({ name: "Shoe", price: 10, stock: 1 });

    // %25 is how a % is written inside a URL.
    const response = await request(app).get("/api/v1/products?q=%25");

    // If % were a wildcard, it would match both products.
    expect(response.body.total).toBe(1);
    expect(response.body.data[0].name).toBe("50% off hat");
  });

  it("answers 400 for a limit above 100", async () => {
    const response = await request(app).get("/api/v1/products?limit=101");

    expect(response.status).toBe(400);
  });

  it("returns one product with an empty images list", async () => {
    const id = await createProduct({ name: "Shoe", price: 19.99, stock: 5 });

    const response = await request(app).get(`/api/v1/products/${id}`);

    expect(response.status).toBe(200);
    expect(response.body.product).toMatchObject({
      id,
      name: "Shoe",
      price: 19.99,
      stockQuantity: 5,
      isAvailable: true,
    });
    expect(response.body.product.images).toEqual([]);
  });

  it("answers 404 PRODUCT_NOT_FOUND for an unknown product and for a removed one", async () => {
    const hidden = await createProduct({ name: "Old hat", price: 10, stock: 5 });
    await pool.query("UPDATE products SET is_available = FALSE WHERE id = $1", [hidden]);

    const unknown = await request(app).get("/api/v1/products/99999");
    const removed = await request(app).get(`/api/v1/products/${hidden}`);

    expect(unknown.status).toBe(404);
    expect(unknown.body.code).toBe("PRODUCT_NOT_FOUND");
    // The same answer for both, so nobody can tell a removed product from one that never existed.
    expect(removed.status).toBe(404);
    expect(removed.body.code).toBe("PRODUCT_NOT_FOUND");
  });

  it("answers 400 when the id in the URL is not a positive number", async () => {
    expect((await request(app).get("/api/v1/products/abc")).status).toBe(400);
    expect((await request(app).get("/api/v1/products/0")).status).toBe(400);
  });
});

describe("admin product routes", () => {
  let admin: TestUser;
  let customer: TestUser;

  beforeEach(async () => {
    await resetDatabase();
    admin = await createUser("admin@example.test", "admin");
    customer = await createUser("customer@example.test");
  });

  it("creates a product, and stock starts at 0 when it is not sent", async () => {
    const response = await request(app)
      .post("/api/v1/products")
      .set("Cookie", cookieFor(admin))
      .send({ name: "  Shoe  ", price: 19.99 });

    expect(response.status).toBe(201);
    expect(response.body.product.stockQuantity).toBe(0);
    // Read the saved row. The name was trimmed by the schema.
    const saved = await readProductRow(response.body.product.id);
    expect(saved.product_name).toBe("Shoe");
    expect(saved.price).toBe("19.99");
    expect(saved.stock_quantity).toBe(0);
  });

  it.each([
    { name: "a missing name", body: { price: 5 }, field: "name" },
    { name: "a name of only spaces", body: { name: "   ", price: 5 }, field: "name" },
    { name: "a negative price", body: { name: "Shoe", price: -1 }, field: "price" },
    { name: "a price with 3 decimals", body: { name: "Shoe", price: 1.234 }, field: "price" },
    { name: "a price that is text", body: { name: "Shoe", price: "5" }, field: "price" },
    { name: "a stock with decimals", body: { name: "Shoe", price: 5, stockQuantity: 2.5 }, field: "stockQuantity" },
    { name: "a negative stock", body: { name: "Shoe", price: 5, stockQuantity: -1 }, field: "stockQuantity" },
  ])("answers 400 for $name and names the field $field", async ({ body, field }) => {
    const response = await request(app).post("/api/v1/products").set("Cookie", cookieFor(admin)).send(body);

    expect(response.status).toBe(400);
    const fields = response.body.details.map((detail: { field: string }) => detail.field);
    expect(fields).toContain(field);
    const count = await pool.query("SELECT COUNT(*)::int AS total FROM products");
    expect(count.rows[0].total).toBe(0);
  });

  it("changes only the fields that were sent", async () => {
    const id = await createProduct({ name: "Shoe", price: 10, stock: 5 });

    const response = await request(app)
      .patch(`/api/v1/products/${id}`)
      .set("Cookie", cookieFor(admin))
      .send({ price: 12.5 });

    expect(response.status).toBe(200);
    expect(response.body.product.price).toBe(12.5);
    const saved = await readProductRow(id);
    expect(saved.price).toBe("12.50");
    expect(saved.product_name).toBe("Shoe");
    expect(saved.stock_quantity).toBe(5);
  });

  it("answers 400 for an update with no fields", async () => {
    const id = await createProduct({ name: "Shoe", price: 10, stock: 5 });

    const response = await request(app).patch(`/api/v1/products/${id}`).set("Cookie", cookieFor(admin)).send({});

    expect(response.status).toBe(400);
  });

  it("answers 404 PRODUCT_NOT_FOUND when updating a product that does not exist", async () => {
    const response = await request(app)
      .patch("/api/v1/products/99999")
      .set("Cookie", cookieFor(admin))
      .send({ price: 1 });

    expect(response.status).toBe(404);
    expect(response.body.code).toBe("PRODUCT_NOT_FOUND");
  });

  it("removes a product by hiding it: the row stays, the public routes no longer show it", async () => {
    const id = await createProduct({ name: "Shoe", price: 10, stock: 5 });

    const response = await request(app).delete(`/api/v1/products/${id}`).set("Cookie", cookieFor(admin));

    expect(response.status).toBe(204);
    // The row is still in the table (old orders point at it), only marked as not available.
    const saved = await readProductRow(id);
    expect(saved.is_available).toBe(false);
    expect((await request(app).get(`/api/v1/products/${id}`)).status).toBe(404);
    expect((await request(app).get("/api/v1/products")).body.total).toBe(0);
  });

  it("answers 404 PRODUCT_NOT_FOUND when removing a product that does not exist", async () => {
    const response = await request(app).delete("/api/v1/products/99999").set("Cookie", cookieFor(admin));

    expect(response.status).toBe(404);
    expect(response.body.code).toBe("PRODUCT_NOT_FOUND");
  });

  it("refuses a customer on create, update and delete, and changes nothing", async () => {
    const id = await createProduct({ name: "Shoe", price: 10, stock: 5 });
    const cookie = cookieFor(customer);

    const create = await request(app).post("/api/v1/products").set("Cookie", cookie).send({ name: "Hat", price: 1 });
    const update = await request(app).patch(`/api/v1/products/${id}`).set("Cookie", cookie).send({ price: 1 });
    const remove = await request(app).delete(`/api/v1/products/${id}`).set("Cookie", cookie);

    expect(create.status).toBe(403);
    expect(update.status).toBe(403);
    expect(remove.status).toBe(403);
    const saved = await readProductRow(id);
    expect(saved.price).toBe("10.00");
    expect(saved.is_available).toBe(true);
    const count = await pool.query("SELECT COUNT(*)::int AS total FROM products");
    expect(count.rows[0].total).toBe(1);
  });

  it("refuses a request without a login cookie with 401", async () => {
    const response = await request(app).post("/api/v1/products").send({ name: "Hat", price: 1 });

    expect(response.status).toBe(401);
  });
});
