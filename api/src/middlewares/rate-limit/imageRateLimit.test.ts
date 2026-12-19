import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import app from "../../app.js";
import { resetDatabase } from "../../test/database.js";
import { cookieFor, createProduct, createUser, type TestUser } from "../../test/factories.js";

// imageUploadLimiter allows 30 requests per 15 minutes per IP address, shared by the three image routes. This test uses up the whole
// allowance of its file, so it is alone in its own file (the counter lives in memory for as long as the file runs, as in
// generalRateLimit.test.ts).
describe("image routes rate limit", () => {
  let admin: TestUser;
  let customer: TestUser;
  let productId: number;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser("admin@example.test", "admin");
    customer = await createUser("customer@example.test");
    productId = await createProduct({ name: "Shoe", price: 10, stock: 5 });
  });

  // Deleting an image that does not exist is the cheapest image request: it needs no S3 and no file, and it answers 404.
  // A 404 therefore shows the request got past the limiter.
  function deleteMissingImage(cookie: string) {
    return request(app).delete(`/api/v1/products/${productId}/images/99999`).set("Cookie", cookie);
  }

  it("answers the first 30 admin requests normally and the 31st with 429 RATE_LIMITED", async () => {
    for (let attempt = 1; attempt <= 30; attempt++) {
      const response = await deleteMissingImage(cookieFor(admin));
      expect(response.status).toBe(404);
    }

    const blocked = await deleteMissingImage(cookieFor(admin));

    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe("RATE_LIMITED");
  });

  it("still answers a customer with 403, because the role check runs before the limiter", async () => {
    // The IP address is already blocked by the previous test. A customer is refused earlier in the route
    // (requireAuth, then requireRole), so the limiter never sees the request.
    const response = await deleteMissingImage(cookieFor(customer));

    expect(response.status).toBe(403);
  });
});
