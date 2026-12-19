import { describe, expect, it } from "vitest";
import { mapTransportError } from "./transportErrors.js";

// An error with a `code`, like the ones Node and the `pg` driver throw.
function errorWithCode(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

describe("mapTransportError: 'the database gave no usable answer'", () => {
  it("answers 503 for connection refused, and hides the host and port", () => {
    const refused = errorWithCode("connect ECONNREFUSED 10.0.0.5:5432", "ECONNREFUSED");

    const result = mapTransportError(refused);

    expect(result?.kind).toBe("SERVICE_UNAVAILABLE");
    expect(result?.code).toBe("SERVICE_UNAVAILABLE");
    expect(result?.message).not.toContain("10.0.0.5");
    expect(result?.cause).toBe(refused);
  });

  it("answers 503 when the pool waited too long for a free connection", () => {
    // This pg error has a message but no code, so it is recognised by its text.
    const result = mapTransportError(new Error("timeout exceeded when trying to connect"));

    expect(result?.kind).toBe("SERVICE_UNAVAILABLE");
  });

  it("answers 503 when a connection was closed under us", () => {
    const result = mapTransportError(new Error("Connection terminated unexpectedly"));

    expect(result?.kind).toBe("SERVICE_UNAVAILABLE");
  });

  // SQLSTATE groups that mean the database has a problem, not the user's data: 08 connection, 40 deadlock, 53 out of
  // resources, 57 shutdown, 58 system error.
  it.each(["08006", "40P01", "53300", "57P01", "58030"])("answers 503 for the Postgres code %s", (sqlstate) => {
    const result = mapTransportError(errorWithCode("database problem", sqlstate));

    expect(result?.kind).toBe("SERVICE_UNAVAILABLE");
  });
});

describe("mapTransportError: errors that are NOT an outage", () => {
  it("returns undefined for a constraint violation, because the database answered", () => {
    expect(mapTransportError(errorWithCode("duplicate key", "23505"))).toBeUndefined();
  });

  it("returns undefined for a programming mistake, so it is not reported as an outage", () => {
    expect(mapTransportError(new TypeError("x is undefined"))).toBeUndefined();
  });

  it("returns undefined for things that are not errors at all", () => {
    expect(mapTransportError("ECONNREFUSED")).toBeUndefined();
    expect(mapTransportError(undefined)).toBeUndefined();
  });
});
