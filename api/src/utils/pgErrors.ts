// mapPgError: turns a DATABASE error into one of OUR errors (AppError), or says "not mine" by returning undefined.
//
// WHY THIS FILE EXISTS: without it every repository would hard-code its own "if 23505 then ..." block, codes would drift
// apart, and every Postgres error nobody wrote a rule for would show the user "500 Something went wrong".
//
// HOW IT IS USED
//   - Repositories call it with the operation they were doing:  throw mapPgError(err, { operation: "create" }) ?? err;
//   - The global error handler calls it WITHOUT context as a safety net for anything a repository did not translate.
//
// RULES THAT NEVER CHANGE
//   - Messages are FIXED, client-safe text. We never copy `err.message` or `err.detail` to the client: they contain
//     table names, constraint names and row values (emails).
//   - The original error is always kept as `cause`, so it reaches the logs but never the response.
//   - `undefined` means "I don't translate this": the caller rethrows the original and the handler's generic 500 applies.

import { AppError, type ErrorKind } from "../middlewares/app-errors/app.errors.js";
import { isNetworkError, isPgConnectionMessageError, isPgError, type PgError } from "./errors.js";

// What the repository was doing. The SAME SQLSTATE can mean different things depending on it:
// 23503 on an INSERT = "the thing you referenced doesn't exist"; on a DELETE = "something still uses this".
// IF OMITTED: both cases would get one message and one of them would be wrong.
export type PgContext = { operation?: "create" | "update" | "delete" | "read" };

// One row = what the client sees when ONE named constraint is violated.
//  - kind:    the category (the HTTP number is chosen later, in http-status.ts)
//  - code:    the stable machine-readable code the frontend branches on
//  - message: fixed text safe to show to a user
//  - field:   optional; becomes details: [{ field }], the same shape zod errors use, so the form can highlight the input
type ConstraintRule = { kind: ErrorKind; code: string; message: string; field?: string };

// The lookup table: constraint name (err.constraint) -> client-facing error.
// The names come from the migrations in db/migration/ (constraints are NAMED on purpose for exactly this reason).
// WHY A TABLE and not if-statements in each repository: one place to read, one place to change, no drift.
// IF OMITTED: each repository invents its own codes, or a unique violation on a NEW constraint wrongly says "email taken".
// `Record<string, ...>` + noUncheckedIndexedAccess: a lookup returns `ConstraintRule | undefined`, so TypeScript forces
// us to handle "constraint not in the table" instead of crashing on `rule.code`.
const CONSTRAINT_RULES: Record<string, ConstraintRule> = {
  users_email_key: {
    kind: "CONFLICT",
    code: "EMAIL_DUPLICATE",
    message: "An account already exists with this email",
    field: "email",
  },
  users_email_lowercase_check: {
    kind: "BAD_REQUEST",
    code: "EMAIL_INVALID",
    message: "Email must be lowercase",
    field: "email",
  },
  users_age_check: {
    kind: "BAD_REQUEST",
    code: "INVALID_INPUT",
    message: "Age must be between 1 and 149",
    field: "age",
  },
  // Fires when two buyers take the last item: `stock_quantity - $1` would go below zero.
  products_stock_quantity_check: {
    kind: "UNPROCESSABLE_ENTITY",
    code: "INSUFFICIENT_STOCK",
    message: "Not enough stock available",
  },
};

// Builds the AppError for a matched table row.
// `new AppError(...)` and not the AppError.conflict() factories, because here the KIND comes from data (the table),
// and the constructor is public. `undefined` details when no field: the handler then omits `details` entirely.
function fromRule(rule: ConstraintRule, cause: PgError): AppError {
  return new AppError(rule.kind, rule.code, rule.message, rule.field ? [{ field: rule.field }] : undefined, cause);
}

// The 503 used for "the database is not usable right now". Shared by the infrastructure check and the class fallback.
// Fixed message: the driver's own text can contain host names and ports.
function databaseUnavailable(cause: unknown): AppError {
  return AppError.serviceUnavailable("SERVICE_UNAVAILABLE", "Service temporarily unavailable. Please try again.", {
    cause,
  });
}

export function mapPgError(err: unknown, context: PgContext = {}): AppError | undefined {
  // 1) We could not reach the database at all (connection refused, pool timeout, dropped connection).
  // FIRST on purpose: these errors have no SQLSTATE, so isPgError below would reject them.
  // IF OMITTED OR LATER: a database outage skips every rule and becomes a generic 500.
  if (isNetworkError(err) || isPgConnectionMessageError(err)) return databaseUnavailable(err);

  // 2) Not a Postgres error (a TypeError, a string ...): not ours to translate.
  // IF OMITTED: a programming mistake would be misreported as a database problem.
  if (!isPgError(err)) return undefined;

  // 3) SPECIFIC RULES: codes where we know the exact business meaning.
  switch (err.code) {
    // 23505 unique_violation / 23514 check_violation: the constraint NAME says what was violated.
    case "23505": {
      const rule = err.constraint ? CONSTRAINT_RULES[err.constraint] : undefined;
      if (rule) return fromRule(rule, err);
      // A constraint we have no row for (e.g. a future UNIQUE): still a clear 409 instead of a 500.
      return AppError.conflict("CONSTRAINT_VIOLATION", "This value conflicts with existing data", { cause: err });
    }
    case "23514": {
      const rule = err.constraint ? CONSTRAINT_RULES[err.constraint] : undefined;
      if (rule) return fromRule(rule, err);
      return AppError.unprocessable("CONSTRAINT_VIOLATION", "The data breaks a rule of the system", { cause: err });
    }

    // 23503 foreign_key_violation: depends on what we were doing (see PgContext).
    case "23503":
      return context.operation === "delete"
        ? // Deleting something other rows still point at (your ON DELETE RESTRICT).
          AppError.conflict("RESOURCE_IN_USE", "This item is still used elsewhere and cannot be deleted", {
            cause: err,
          })
        : // Inserting/updating a row that points at something that does not exist (e.g. productId 9999).
          AppError.unprocessable("REFERENCE_NOT_FOUND", "A referenced item does not exist", { cause: err });

    // 23502 not_null_violation: OUR code forgot a required value. That is a BUG, not the user's fault.
    // `return undefined` BEFORE the class fallback on purpose: otherwise class "23" below would answer 409 and hide the bug.
    // IF OMITTED: a programming mistake looks like a user conflict and nobody investigates.
    case "23502":
      return undefined;
  }

  // 4) CLASS FALLBACK: the first two characters of a SQLSTATE group related codes. This covers codes we never listed.
  // IF OMITTED: every Postgres code without its own rule is a 500 until someone writes one.
  switch (err.code.slice(0, 2)) {
    // 22 = data exception: a submitted value is unacceptable (too long 22001, out of range 22003, bad number text 22P02,
    // bad date 22007 ...). The user can fix it, so 400.
    case "22":
      return AppError.badRequest("INVALID_INPUT", "A submitted value is not acceptable", { cause: err });
    // 23 = any other integrity violation we did not list.
    case "23":
      return AppError.conflict("CONSTRAINT_VIOLATION", "This value conflicts with existing data", { cause: err });
    // 08 connection, 40 deadlock/serialization (retryable), 53 out of resources (too many connections),
    // 57 operator intervention (shutdown, cancelled query), 58 system error: the DATABASE is unavailable, not the user's fault.
    case "08":
    case "40":
    case "53":
    case "57":
    case "58":
      return databaseUnavailable(err);
    // 28 wrong password, 3D missing database, 42 missing table/column/syntax error, 25 bad transaction state:
    // bugs or ops problems. They stay generic 500s (and are logged), and must NEVER tell the user about our tables.
    default:
      return undefined;
  }
}
