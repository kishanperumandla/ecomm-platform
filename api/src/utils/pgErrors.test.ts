import { describe, expect, it } from "vitest";
import { mapPgError } from "./pgErrors.js";

// Builds an error that looks like the one the `pg` driver throws: a normal Error with a `code` (the SQLSTATE) and,
// for constraint problems, the name of the constraint. The message holds an email on purpose, like a real Postgres message,
// so the tests can check that it never reaches the client.
function pgError(code: string, constraint?: string): Error {
  return Object.assign(new Error('duplicate key value for "ana@example.test"'), { code, constraint });
}

describe("mapPgError: named constraints", () => {
  // One row per constraint in CONSTRAINT_RULES. `it.each` runs the same test body once for each row.
  // `$constraint` in the title is replaced by the value of that row, so a failure says which constraint broke.
  it.each([
    { constraint: "users_email_key", sqlstate: "23505", kind: "CONFLICT", code: "EMAIL_DUPLICATE" },
    { constraint: "users_email_lowercase_check", sqlstate: "23514", kind: "BAD_REQUEST", code: "EMAIL_INVALID" },
    { constraint: "users_age_check", sqlstate: "23514", kind: "BAD_REQUEST", code: "INVALID_INPUT" },
    {
      constraint: "products_stock_quantity_check",
      sqlstate: "23514",
      kind: "UNPROCESSABLE_ENTITY",
      code: "INSUFFICIENT_STOCK",
    },
    {
      constraint: "orders_user_id_idempotency_key_key",
      sqlstate: "23505",
      kind: "CONFLICT",
      code: "IDEMPOTENCY_KEY_IN_USE",
    },
  ])("translates $constraint to $code", ({ constraint, sqlstate, kind, code }) => {
    const result = mapPgError(pgError(sqlstate, constraint));

    expect(result?.kind).toBe(kind);
    expect(result?.code).toBe(code);
  });

  it("names the field for a constraint that belongs to one input", () => {
    const result = mapPgError(pgError("23505", "users_email_key"));

    expect(result?.details).toEqual([{ field: "email" }]);
  });
});

describe("mapPgError: constraints without a rule", () => {
  it("answers 409 for an unknown unique constraint", () => {
    const result = mapPgError(pgError("23505", "some_future_unique"));

    expect(result?.kind).toBe("CONFLICT");
    expect(result?.code).toBe("CONSTRAINT_VIOLATION");
  });

  it("answers 422 for an unknown check constraint", () => {
    const result = mapPgError(pgError("23514", "some_future_check"));

    expect(result?.kind).toBe("UNPROCESSABLE_ENTITY");
    expect(result?.code).toBe("CONSTRAINT_VIOLATION");
  });
});

describe("mapPgError: foreign keys", () => {
  it("means 'the thing you point at does not exist' when creating", () => {
    const result = mapPgError(pgError("23503"), { operation: "create" });

    expect(result?.code).toBe("REFERENCE_NOT_FOUND");
    expect(result?.kind).toBe("UNPROCESSABLE_ENTITY");
  });

  it("means 'something still uses this' when deleting", () => {
    const result = mapPgError(pgError("23503"), { operation: "delete" });

    expect(result?.code).toBe("RESOURCE_IN_USE");
    expect(result?.kind).toBe("CONFLICT");
  });
});

describe("mapPgError: class fallback", () => {
  // The first two characters of a SQLSTATE name its group. Codes with no rule of their own use the rule of their group.
  it("answers 400 INVALID_INPUT for a data exception such as 22001 (value too long)", () => {
    const result = mapPgError(pgError("22001"));

    expect(result?.kind).toBe("BAD_REQUEST");
    expect(result?.code).toBe("INVALID_INPUT");
  });

  it("answers 400 INVALID_INPUT for 22P02 (text that is not a number)", () => {
    expect(mapPgError(pgError("22P02"))?.code).toBe("INVALID_INPUT");
  });

  it("answers 409 for another integrity violation, such as 23001", () => {
    const result = mapPgError(pgError("23001"));

    expect(result?.kind).toBe("CONFLICT");
    expect(result?.code).toBe("CONSTRAINT_VIOLATION");
  });
});

describe("mapPgError: errors that are NOT translated", () => {
  // `undefined` means "not mine". The caller then lets the error fall through to the generic 500, which logs it loudly.
  it("returns undefined for 23502 (not null violation), because it is a bug in our code", () => {
    expect(mapPgError(pgError("23502"))).toBeUndefined();
  });

  it("returns undefined for 42P01 (missing table), so a bad deploy is not hidden as a user error", () => {
    expect(mapPgError(pgError("42P01"))).toBeUndefined();
  });

  it("returns undefined for 28P01 (wrong database password)", () => {
    expect(mapPgError(pgError("28P01"))).toBeUndefined();
  });

  it("returns undefined for errors that are not Postgres errors", () => {
    expect(mapPgError(new TypeError("x is undefined"))).toBeUndefined();
    expect(mapPgError("a plain string")).toBeUndefined();
    expect(mapPgError(null)).toBeUndefined();
    // A Node error code is not a SQLSTATE, even though it has a `code` text.
    expect(mapPgError(Object.assign(new Error("no such file"), { code: "ENOENT" }))).toBeUndefined();
  });
});

describe("mapPgError: what the client may see", () => {
  it("never copies the database message into the answer, and keeps the original error as the cause", () => {
    const original = pgError("23505", "users_email_key");

    const result = mapPgError(original);

    // The Postgres message contains an email. Only the fixed text of the rule may be shown.
    expect(result?.message).not.toContain("ana@example.test");
    expect(JSON.stringify(result?.details)).not.toContain("ana@example.test");
    // The original error is kept for the logs.
    expect(result?.cause).toBe(original);
  });
});
