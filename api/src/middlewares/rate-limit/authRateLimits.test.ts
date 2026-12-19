import { hash } from "bcrypt";
import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import app from "../../app.js";
import { pool } from "../../db.js";
import { resetDatabase } from "../../test/database.js";
import { createUser } from "../../test/factories.js";

// The rate limiters keep their counters in memory, per IP address, for as long as this test file runs. Supertest always comes from
// the same address, so ALL tests in this file share the same counters, and the ORDER of the tests matters:
//   1. the successful logins run first, while the failed-login counter is still 0,
//   2. then the failed logins use up the allowance,
//   3. the register test uses its own counter, so it does not care about the first two.
// Do not reorder these tests, and do not add a login test after the "blocks" test: that IP address is blocked from then on.
const PASSWORD = "correct-password-1";

describe("login and register limits", () => {
  beforeAll(async () => {
    await resetDatabase();
    const user = await createUser("ana@example.test");
    await pool.query("UPDATE users SET password_hashed = $1 WHERE id = $2", [await hash(PASSWORD, 4), user.id]);
  });

  function login(password: string) {
    return request(app).post("/api/v1/auth/login").send({ email: "ana@example.test", password });
  }

  it("does not count successful logins (12 in a row are fine, the limit is 10 failures)", async () => {
    for (let attempt = 1; attempt <= 12; attempt++) {
      const response = await login(PASSWORD);
      expect(response.status).toBe(200);
    }
  });

  it("blocks the 11th failed login with 429 RATE_LIMITED, even with the right password", async () => {
    for (let attempt = 1; attempt <= 10; attempt++) {
      const response = await login("wrong-password-1");
      expect(response.status).toBe(401);
    }

    const blocked = await login(PASSWORD);

    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe("RATE_LIMITED");
    // A 429 goes through the same error handler as every other error, so it has the same shape.
    expect(typeof blocked.body.requestId).toBe("string");
  });

  it("blocks the 6th register request with 429 RATE_LIMITED", async () => {
    // The body is refused by validation (the two passwords differ), which is quick. Refused requests are counted too.
    const body = {
      firstName: "Ana",
      lastName: "Lopez",
      email: "new@example.test",
      age: 30,
      password: PASSWORD,
      confirmPassword: "something-else-1",
    };

    for (let attempt = 1; attempt <= 5; attempt++) {
      const response = await request(app).post("/api/v1/auth/register").send(body);
      expect(response.status).toBe(400);
    }
    const blocked = await request(app).post("/api/v1/auth/register").send(body);

    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe("RATE_LIMITED");
  });
});
