import { describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { z } from "zod";
import { AppError } from "../app-errors/app.errors.js";
import { globalErrorHandler } from "./globalErrorHandler.js";

// These tests call globalErrorHandler directly, as a normal function. No Express app, no HTTP request, no database.
// Instead of a real request and response, they get two small fake objects that only have the parts the handler uses,
// and they record what the handler did with them.
function runHandler(error: unknown, options: { headersSent?: boolean } = {}) {
  // vi.fn() creates a function that does nothing except remember how it was called.
  const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
  const json = vi.fn();
  const status = vi.fn();
  const next = vi.fn();

  const fakeRequest = { id: "req-123", log };
  // status() must return the response, because the handler chains it: res.status(404).json(...)
  const fakeResponse = { headersSent: options.headersSent ?? false, status, json };
  status.mockReturnValue(fakeResponse);

  // The fakes are not complete Request and Response objects, so TypeScript is told to accept them. This is the only place
  // in this file that needs it.
  globalErrorHandler(error, fakeRequest as unknown as Request, fakeResponse as unknown as Response, next);

  return {
    statusCode: status.mock.calls[0]?.[0] as number | undefined,
    body: json.mock.calls[0]?.[0],
    log,
    next,
    json,
  };
}

describe("globalErrorHandler", () => {
  it("answers an AppError with its own status, code and message", () => {
    const result = runHandler(AppError.notFound("ORDER_NOT_FOUND", "Order not found"));

    expect(result.statusCode).toBe(404);
    expect(result.body).toEqual({ code: "ORDER_NOT_FOUND", message: "Order not found", requestId: "req-123" });
  });

  it("sends the details of an AppError to the client", () => {
    const details = [{ field: "productId", message: "Product 5 is not available" }];
    const result = runHandler(
      AppError.unprocessable("PRODUCT_NOT_AVAILABLE", "Product 5 is not available", { details }),
    );

    expect(result.statusCode).toBe(422);
    expect(result.body.details).toEqual(details);
  });

  it("turns a ZodError into 400 BAD_REQUEST with one detail per wrong field", () => {
    // Make a real ZodError the same way the app gets one: a schema that rejects the data.
    const schema = z.object({ email: z.string() });
    const parsed = schema.safeParse({ email: 5 });
    if (parsed.success) throw new Error("the test data should have been rejected");

    const result = runHandler(parsed.error);

    expect(result.statusCode).toBe(400);
    expect(result.body.code).toBe("BAD_REQUEST");
    expect(result.body.details).toHaveLength(1);
    expect(result.body.details[0].field).toBe("email");
  });

  it("turns a body parser error for broken JSON into 400 INVALID_JSON", () => {
    // express.json() throws an Error that has a `status` number and a `type` text. This builds one by hand.
    const parserError = Object.assign(new Error("Unexpected token } in JSON at position 12"), {
      status: 400,
      type: "entity.parse.failed",
    });

    const result = runHandler(parserError);

    expect(result.statusCode).toBe(400);
    expect(result.body.code).toBe("INVALID_JSON");
    // The parser's own sentence must not be echoed to the client.
    expect(result.body.message).not.toContain("Unexpected token");
  });

  it("turns a body parser error for a too large body into 413 PAYLOAD_TOO_LARGE", () => {
    const parserError = Object.assign(new Error("request entity too large"), { status: 413, type: "entity.too.large" });

    const result = runHandler(parserError);

    expect(result.statusCode).toBe(413);
    expect(result.body.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("answers an unexpected error with a vague 500 that hides the real message", () => {
    const result = runHandler(new Error('relation "secret_table" does not exist'));

    expect(result.statusCode).toBe(500);
    expect(result.body.code).toBe("INTERNAL_SERVER_ERROR");
    expect(result.body.message).toBe("Something went wrong");
    // Look at the whole body as text, so a leak in ANY field is found.
    expect(JSON.stringify(result.body)).not.toContain("secret_table");
  });

  it("answers a connection-refused error with 503 SERVICE_UNAVAILABLE, not 500", () => {
    const refused = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), { code: "ECONNREFUSED" });

    const result = runHandler(refused);

    expect(result.statusCode).toBe(503);
    expect(result.body.code).toBe("SERVICE_UNAVAILABLE");
    // The host and port from the driver's message must not reach the client.
    expect(JSON.stringify(result.body)).not.toContain("127.0.0.1");
  });

  it("always puts the request id in the response", () => {
    expect(runHandler(new Error("any")).body.requestId).toBe("req-123");
    expect(runHandler(AppError.notFound("X", "x")).body.requestId).toBe("req-123");
  });

  // LOG LEVELS: each error must be logged exactly once, at the level that fits.

  it("logs an unexpected error at level error, once", () => {
    const result = runHandler(new Error("boom"));

    expect(result.log.error).toHaveBeenCalledTimes(1);
    expect(result.log.warn).not.toHaveBeenCalled();
    expect(result.log.info).not.toHaveBeenCalled();
  });

  it("logs a 401 at level warn", () => {
    const result = runHandler(AppError.unAuthorised("NOT_AUTHENTICATED", "Please log in"));

    expect(result.log.warn).toHaveBeenCalledTimes(1);
    expect(result.log.error).not.toHaveBeenCalled();
  });

  it("logs another 4xx, such as 404, at level info", () => {
    const result = runHandler(AppError.notFound("ORDER_NOT_FOUND", "Order not found"));

    expect(result.log.info).toHaveBeenCalledTimes(1);
    expect(result.log.error).not.toHaveBeenCalled();
    expect(result.log.warn).not.toHaveBeenCalled();
  });

  it("does not answer a second time when the response was already started", () => {
    const error = new Error("late failure");

    const result = runHandler(error, { headersSent: true });

    expect(result.json).not.toHaveBeenCalled();
    expect(result.next).toHaveBeenCalledWith(error);
  });
});
