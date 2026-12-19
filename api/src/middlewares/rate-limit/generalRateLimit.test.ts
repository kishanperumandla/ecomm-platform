import { describe, expect, it } from "vitest";
import request from "supertest";
import app from "../../app.js";

// generalLimiter allows 100 requests per 15 minutes per IP address, for every route behind it. This test is alone in its own
// file because it uses up the whole allowance of the test file: the counter lives in memory for as long as the file runs.
describe("general rate limit", () => {
  it("answers the first 100 requests normally and the 101st with 429 RATE_LIMITED", async () => {
    // An unknown URL costs nothing (no database) and answers 404, which is how we know the request was NOT limited.
    for (let attempt = 1; attempt <= 100; attempt++) {
      const response = await request(app).get("/api/v1/nothing-here");
      expect(response.status).toBe(404);
    }

    const blocked = await request(app).get("/api/v1/nothing-here");

    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe("RATE_LIMITED");
  });

  it("does not limit /health, which a load balancer calls all the time", async () => {
    // The previous test already used up the allowance of this IP address. /health is registered BEFORE the limiter, so it still answers.
    const response = await request(app).get("/health");

    expect(response.status).toBe(200);
  });
});
