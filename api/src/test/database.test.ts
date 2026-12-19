import { beforeEach, describe, expect, it } from "vitest";
import { pool } from "../db.js";
import { assertTestDatabase, resetDatabase } from "./database.js";

describe("assertTestDatabase", () => {
  it("accepts a name that ends with _test", () => {
    // `toThrow` checks that a function throws an error. You must pass a FUNCTION, `() => assertTestDatabase(...)`, and not
    // the call itself. IF YOU WROTE expect(assertTestDatabase("x")).toThrow(): the error would be thrown while the argument is
    // evaluated, before `expect` runs, and the test would crash instead of checking anything.
    // `.not` reverses the check: this one passes only when nothing is thrown.
    expect(() => assertTestDatabase("ecomm_db_test")).not.toThrow();
  });

  it("refuses the development database name", () => {
    // `toThrow("text")` also checks that the error message contains that text.
    expect(() => assertTestDatabase("ecomm_db")).toThrow("does not end with");
  });
});

describe("resetDatabase", () => {
  // `beforeEach` runs before EVERY test in this `describe` block. Here it makes sure each test starts with empty tables.
  // This is the pattern that every test file that uses data will use.
  beforeEach(async () => {
    await resetDatabase();
  });

  // A small helper for this file: inserts one user straight into the table and returns the new id.
  // `password_hashed` is not a real hash, because these tests never log in. The other columns have defaults.
  async function insertUser(email: string) {
    const result = await pool.query(
      `INSERT INTO users (first_name, last_name, email, age, password_hashed) VALUES ('Test', 'User', $1, 30, 'not-a-real-hash') RETURNING id`,
      [email],
    );
    return result.rows[0].id as number;
  }

  it("starts every test with an empty users table", async () => {
    // `::int` turns the count into a number (Postgres returns COUNT as text to JavaScript).
    const result = await pool.query("SELECT count(*)::int AS total FROM users");
    expect(result.rows[0].total).toBe(0);
  });

  it("gives the first user id 1 in every test, even after another test inserted one", async () => {
    expect(await insertUser("first@example.test")).toBe(1);
  });

  it("does the same again in a second test (ids are reset)", async () => {
    // The previous test also inserted a user. If RESTART IDENTITY did not work, this user would get id 2.
    expect(await insertUser("second@example.test")).toBe(1);
  });

  it("keeps the record of applied migrations", async () => {
    // flyway_schema_history must NOT be emptied (see the comment in database.ts).
    const result = await pool.query("SELECT count(*)::int AS total FROM flyway_schema_history");
    expect(result.rows[0].total).toBeGreaterThan(0);
  });
});
