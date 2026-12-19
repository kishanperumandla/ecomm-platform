// `describe`, `it` and `expect` come from Vitest. They are the three words every test file uses.
import { describe, expect, it } from "vitest";
// `request` is the Supertest function that sends HTTP requests to an Express app.
import request from "supertest";
// The Express app itself. This file does NOT start a server (index.ts does that). Supertest talks to `app` in memory.
import app from "./app.js";

// `describe` groups tests that belong together. The text is only a label that appears in the output.
describe("an unknown URL", () => {
  // `it` is ONE test. The text is a sentence that finishes "it ..." and says what should happen.
  // Write the sentence so that, when the test fails, the failure message alone tells you what is broken.
  // `async` because sending a request takes time, and `await` is used inside.
  it("answers 404 in the standard error format", async () => {
    // ARRANGE + ACT: send the request. This is the `curl` command of this test.
    // `await` waits for the response. WITHOUT `await`, `response` would be a promise and every check below would fail.
    const response = await request(app).get("/api/v1/this-route-does-not-exist");

    // ASSERT: check the result. `expect(actual).toBe(expected)` fails the test when the two values are different.
    // A test passes only if it reaches its end without any failed `expect`.
    expect(response.status).toBe(405);

    // The test checks `code`, not `message`, for the same reason your frontend will: the `code` is the stable part of an
    // error, and the human-readable `message` may be reworded someday.
    // IF THE TEST CHECKED THE MESSAGE: it would fail for a harmless wording change.
    expect(response.body.code).toBe("ROUTE_NOT_FOUND");

    // Every error must carry a requestId, and it must equal the X-Request-Id header, as docs/error-codes.md says.
    // Node lowercases header names, so the header is read as "x-request-id".
    expect(typeof response.body.requestId).toBe("string");
    expect(response.headers["x-request-id"]).toBe(response.body.requestId);
  });
});

describe("a protected route without a login cookie", () => {
  it("answers 401 NOT_AUTHENTICATED", async () => {
    // No cookie is sent, so requireAuth must refuse before the route runs (and before any database query).
    const response = await request(app).get("/api/v1/orders");

    expect(response.status).toBe(401);
    expect(response.body.code).toBe("NOT_AUTHENTICATED");
  });
});

describe("a request body that is not valid JSON", () => {
  it("answers 400 INVALID_JSON", async () => {
    const response = await request(app)
      .post("/api/v1/auth/login")
      // The Content-Type header tells Express to parse the body as JSON.
      // IF IT WERE MISSING: Express would not try to parse the body, and there would be no JSON error to test.
      .set("Content-Type", "application/json")
      // `.send(...)` with a string sends exactly that text. This text is deliberately broken JSON (no quotes, no closing brace).
      .send("{ this is not json");

    expect(response.status).toBe(400);
    expect(response.body.code).toBe("INVALID_JSON");
  });
});

describe("a request body that is too large", () => {
  it("answers 413 PAYLOAD_TOO_LARGE", async () => {
    // The app accepts JSON bodies up to 100 kb (express.json({ limit: "100kb" })). This body is about 200 kb.
    // "x".repeat(200_000) makes a text of 200 000 letters x. The email field is only the carrier for it.
    const response = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "ana@example.test", password: "x".repeat(200_000) });

    expect(response.status).toBe(413);
    expect(response.body.code).toBe("PAYLOAD_TOO_LARGE");
  });
});
