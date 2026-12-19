import { hash } from "bcrypt";
import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import app from "../../app.js";
import { pool } from "../../db.js";
import { resetDatabase } from "../../test/database.js";
import { cookieFor, createUser, type TestUser } from "../../test/factories.js";

const PASSWORD = "correct-password-1";

// createUser() from the factories stores a fake password hash, so nobody can log in with it. Tests that call POST /auth/login
// need a user with a REAL hash. This helper creates the user and then replaces the hash.
// bcrypt cost 4 is the lowest allowed: the test hash is computed in a few milliseconds. The app itself uses 12, and that
// value only matters for the app's own hashing.
async function createUserWithPassword(email: string): Promise<TestUser> {
  const user = await createUser(email);
  const passwordHash = await hash(PASSWORD, 4);
  await pool.query("UPDATE users SET password_hashed = $1 WHERE id = $2", [passwordHash, user.id]);
  return user;
}

// RATE LIMITS: the limiters keep their counters in memory for as long as this test file runs. POST /auth/register allows
// 5 requests per 15 minutes, and this file sends 3. Login counts only failed attempts (limit 10), and this file sends 3.
// If you add more register tests, count them: the sixth would answer 429 RATE_LIMITED.
describe("register", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  const validBody = {
    firstName: "Ana",
    lastName: "Lopez",
    email: "ana@example.test",
    age: 30,
    password: PASSWORD,
    confirmPassword: PASSWORD,
  };

  it("creates a customer, even when the client asks for the admin role", async () => {
    // `role: "admin"` is not part of the register schema. A client that sends it must be ignored, not obeyed.
    const response = await request(app)
      .post("/api/v1/auth/register")
      .send({ ...validBody, role: "admin" });

    expect(response.status).toBe(201);
    expect(response.body.user.email).toBe("ana@example.test");

    // The answer is not enough: read the row that was really saved.
    const saved = await pool.query("SELECT role, password_hashed FROM users WHERE email = $1", ["ana@example.test"]);
    expect(saved.rows[0].role).toBe("customer");
    // A bcrypt hash and not the password itself. "$2" is how every bcrypt hash starts.
    expect(saved.rows[0].password_hashed).not.toBe(PASSWORD);
    expect(saved.rows[0].password_hashed.startsWith("$2")).toBe(true);
    // The hash must not travel back to the client.
    expect(JSON.stringify(response.body)).not.toContain("$2");
  });

  it("answers 409 EMAIL_DUPLICATE when the email is already registered", async () => {
    await createUser("ana@example.test");

    const response = await request(app).post("/api/v1/auth/register").send(validBody);

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("EMAIL_DUPLICATE");
  });

  it("answers 400 when the two passwords are different", async () => {
    const response = await request(app)
      .post("/api/v1/auth/register")
      .send({ ...validBody, confirmPassword: "something-else-1" });

    expect(response.status).toBe(400);
    expect(response.body.details[0].field).toBe("confirmPassword");
    const saved = await pool.query("SELECT COUNT(*)::int AS total FROM users");
    expect(saved.rows[0].total).toBe(0);
  });
});

describe("login and logout", () => {
  beforeEach(async () => {
    await resetDatabase();
    await createUserWithPassword("ana@example.test");
  });

  it("logs in with the right password and sets an HttpOnly cookie", async () => {
    const response = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "ana@example.test", password: PASSWORD });

    expect(response.status).toBe(200);
    // Supertest gives `set-cookie` as a list, one text per cookie.
    const cookies = response.headers["set-cookie"] as unknown as string[];
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toContain("access_token=");
    expect(cookies[0]).toContain("HttpOnly");
    // The token is only in the cookie, never in the body.
    expect(JSON.stringify(response.body)).not.toContain("eyJ");
  });

  it("finds the user when the email is written in capital letters", async () => {
    const response = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "ANA@Example.TEST", password: PASSWORD });

    expect(response.status).toBe(200);
  });

  it("answers a wrong password and an unknown email in exactly the same way", async () => {
    const wrongPassword = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "ana@example.test", password: "wrong-password-1" });
    const unknownEmail = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "nobody@example.test", password: PASSWORD });

    expect(wrongPassword.status).toBe(401);
    expect(wrongPassword.body.code).toBe("INVALID_CREDENTIALS");
    // If the two answers differed in any word, a visitor could find out which emails have an account.
    expect(unknownEmail.status).toBe(wrongPassword.status);
    expect(unknownEmail.body.code).toBe(wrongPassword.body.code);
    expect(unknownEmail.body.message).toBe(wrongPassword.body.message);
    // Neither sets a cookie.
    expect(wrongPassword.headers["set-cookie"]).toBeUndefined();
    expect(unknownEmail.headers["set-cookie"]).toBeUndefined();
  });

  it("clears the cookie on logout, also without being logged in", async () => {
    const response = await request(app).post("/api/v1/auth/logout");

    expect(response.status).toBe(204);
    const cookies = response.headers["set-cookie"] as unknown as string[];
    expect(cookies[0]).toContain("access_token=;");
  });
});

describe("protected routes", () => {
  let customer: TestUser;
  let admin: TestUser;

  beforeEach(async () => {
    await resetDatabase();
    customer = await createUser("customer@example.test");
    admin = await createUser("admin@example.test", "admin");
  });

  it("GET /auth/me returns the logged-in user without the password hash", async () => {
    const response = await request(app).get("/api/v1/auth/me").set("Cookie", cookieFor(customer));

    expect(response.status).toBe(200);
    expect(response.body.user.email).toBe("customer@example.test");
    expect(JSON.stringify(response.body)).not.toContain("not-a-real-hash");
  });

  it("answers 401 INVALID_TOKEN for a cookie that is not a real token", async () => {
    const response = await request(app).get("/api/v1/auth/me").set("Cookie", "access_token=this-is-not-a-jwt");

    expect(response.status).toBe(401);
    expect(response.body.code).toBe("INVALID_TOKEN");
  });

  it("answers 401 when the token is valid but its user no longer exists", async () => {
    const cookie = cookieFor(customer);
    await pool.query("DELETE FROM users WHERE id = $1", [customer.id]);

    const response = await request(app).get("/api/v1/auth/me").set("Cookie", cookie);

    expect(response.status).toBe(401);
    expect(response.body.code).toBe("INVALID_TOKEN");
  });

  it("answers 403 FORBIDDEN when a customer calls an admin route", async () => {
    const response = await request(app).post("/api/v1/products").set("Cookie", cookieFor(customer)).send({});

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("FORBIDDEN");
  });

  it("lets an admin past the role check (control for the test above)", async () => {
    // The body is empty on purpose. The admin is not stopped by the role check, so the request reaches validation and
    // fails there with 400. A 400 here proves that the 403 above came from the ROLE and not from the route being broken.
    const response = await request(app).post("/api/v1/products").set("Cookie", cookieFor(admin)).send({});

    expect(response.status).toBe(400);
  });
});
