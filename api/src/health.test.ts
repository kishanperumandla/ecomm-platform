import { describe, expect, it } from "vitest";
import request from "supertest";
import app from "./app.js";

describe("GET /health", () => {
  it("reports the app and the database as up", async () => {
    // /health runs `SELECT 1` against the database. This test therefore also proves that the app can connect to the test
    // database with the settings from vitest.config.ts.
    const response = await request(app).get("/health");

    expect(response.status).toBe(200);
    // `toEqual` compares a whole object, field by field. (`toBe` would compare object identity, and two separate objects
    // are never identical, even when their content is the same.)
    expect(response.body).toEqual({ status: "ok", db: "up" });
  });
});
