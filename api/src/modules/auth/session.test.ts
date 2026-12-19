import jwt from "jsonwebtoken";
import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import app from "../../app.js";
import { pool } from "../../db.js";
import { resetDatabase } from "../../test/database.js";
import { cookieFor, createUser } from "../../test/factories.js";
import { AUTH_COOKIE_NAME } from "./cookie.js";

// The login token is a signed text (a JWT). It says who the user is and, inside it, which role the user had at login.
// These tests check that the app does not simply believe the token: it checks the signature, the expiry date, and it reads
// the user's CURRENT row from the database on every request.
describe("login token and current user data", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("uses the role in the database, not the role written in the token (demoted admin)", async () => {
    const admin = await createUser("admin@example.test", "admin");
    // This token says "admin". It was signed while the user was still an admin.
    const oldAdminCookie = cookieFor(admin);
    await pool.query("UPDATE users SET role = 'customer' WHERE id = $1", [admin.id]);

    // Empty body: an admin would be stopped later by validation (400). A customer is stopped earlier by the role check (403).
    const response = await request(app).post("/api/v1/products").set("Cookie", oldAdminCookie).send({});

    expect(response.status).toBe(403);
  });

  it("gives a promoted customer the new role without a new login (control for the test above)", async () => {
    const user = await createUser("user@example.test");
    const cookie = cookieFor(user);
    await pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [user.id]);

    const response = await request(app).post("/api/v1/products").set("Cookie", cookie).send({});

    // 400 means the request passed the role check and was stopped by validation.
    expect(response.status).toBe(400);
  });

  it("shows the current role on GET /auth/me", async () => {
    const user = await createUser("user@example.test");
    const cookie = cookieFor(user);
    await pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [user.id]);

    const response = await request(app).get("/api/v1/auth/me").set("Cookie", cookie);

    expect(response.body.user.role).toBe("admin");
  });

  it("refuses a token that was signed with a different secret", async () => {
    const user = await createUser("user@example.test");
    // Anyone can create a token like this. Only a token signed with the app's own secret may be accepted.
    const forged = jwt.sign({ role: "admin" }, "some-other-secret-that-is-at-least-32-chars", {
      algorithm: "HS256",
      subject: String(user.id),
      expiresIn: "15m",
    });

    const response = await request(app).get("/api/v1/auth/me").set("Cookie", `${AUTH_COOKIE_NAME}=${forged}`);

    expect(response.status).toBe(401);
    expect(response.body.code).toBe("INVALID_TOKEN");
  });

  it("refuses a token that has expired", async () => {
    const user = await createUser("user@example.test");
    // The app's own secret is in vitest.config.ts. A negative lifetime makes the token expired from the start.
    const expired = jwt.sign({ role: "customer" }, "test-only-secret-that-is-at-least-32-characters-long", {
      algorithm: "HS256",
      subject: String(user.id),
      expiresIn: -10,
    });

    const response = await request(app).get("/api/v1/auth/me").set("Cookie", `${AUTH_COOKIE_NAME}=${expired}`);

    expect(response.status).toBe(401);
    expect(response.body.code).toBe("INVALID_TOKEN");
  });
});
