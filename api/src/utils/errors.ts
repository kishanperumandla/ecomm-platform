// TYPE GUARDS that answer ONE question about a caught error: "what KIND of failure is this?"
//   isPgError                  -> the database answered and said no (a real Postgres SQLSTATE such as 23505)
//   isNetworkError             -> we could not reach the database at all (ECONNREFUSED ...)
//   isPgConnectionMessageError -> two `pg` library errors that have a message but NO code (pool timeout, dropped connection)
//
// SHARED: isNetworkError is about the Node/OS socket, not about Postgres, so any adapter (database, and later the
//         payment/email adapters in src/integrations/) reuses it AFTER unwrapping its own SDK's error wrapper.
//
// WHY three separate checks: the next layer (mapPgError) treats "the database refused your data" (usually a 4xx)
//      differently from "we can't reach the database" (a 503). If they were mixed, an outage could be reported to the
//      user as their own mistake, or the reverse.
//
// WHY type guards (`err is X`) and not plain booleans: after `if (isPgError(err))` TypeScript treats `err` as PgError,
//      so `err.constraint` compiles. IF THEY RETURNED BOOLEAN: you'd write `(err as any).constraint`, which switches off
//      type checking exactly where mistakes are most likely.

// The subset of node-postgres error fields we actually use.
export type PgError = Error & {
  code: string; // 5-character SQLSTATE, e.g. "23505" = unique_violation
  constraint?: string; // name of the violated constraint, e.g. "users_email_key"
  table?: string;
  detail?: string; // WARNING: contains row values (e.g. the email). Never send to clients, never log.
};

// A real Postgres SQLSTATE: exactly 5 characters, digits or UPPERCASE letters ("23505", "42P01", "08006").
// IF OMITTED: any string `code` counts as a Postgres error, including Node codes like "ENOENT".
const SQLSTATE_FORMAT = /^[0-9A-Z]{5}$/;

// Node/OS-level "could not reach the server" codes. NOT Postgres errors: no database answered.
// WHY a Set: `has()` is a fast, readable membership check, and ONE list is shared by two functions below.
// IF THE LIST WERE COPIED INTO EACH FUNCTION: the copies would drift apart.
const NETWORK_ERROR_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EPIPE", "EHOSTUNREACH"]);

// Two `pg` library errors carry a message but NO `code`, so their text is the only way to recognise them:
//  - the pool gave up waiting for a free connection (the timeout we set in db.ts),
//  - an existing connection was closed under us.
// IF OMITTED: both would fall through to a generic 500 instead of "database unavailable".
const CODELESS_CONNECTION_MESSAGES = ["timeout exceeded when trying to connect", "Connection terminated unexpectedly"];

// Is this a "server unreachable" error?
// `err: unknown` because anything can be thrown in JavaScript (a string, null, a plain object ...).
export function isNetworkError(err: unknown): err is Error & { code: string } {
  return (
    // Rejects strings and plain objects: only real Error instances count.
    err instanceof Error &&
    // Safe property check: reading `err.code` directly would not compile (and could be undefined at runtime).
    "code" in err &&
    typeof err.code === "string" &&
    // The actual decision. IF OMITTED: every coded error would count as a network error.
    NETWORK_ERROR_CODES.has(err.code)
  );
}

// Is this a real Postgres error? `expectedCode` is optional: omit it to mean "any Postgres error".
export function isPgError(err: unknown, expectedCode?: string): err is PgError {
  return (
    err instanceof Error &&
    "code" in err &&
    typeof err.code === "string" &&
    // Must LOOK like a SQLSTATE. IF OMITTED: "ENOENT", "ERR_INVALID_ARG_TYPE" ... pass as Postgres errors.
    SQLSTATE_FORMAT.test(err.code) &&
    // "EPIPE" is 5 uppercase letters, so the regex alone lets it through. This line removes the look-alikes.
    // IF OMITTED: a dead connection is reported as a Postgres error and may be mapped to the wrong status.
    !NETWORK_ERROR_CODES.has(err.code) &&
    // Unchanged: `isPgError(err, "23505")` keeps working for existing callers (user.repository.ts).
    (expectedCode === undefined || err.code === expectedCode)
  );
}

// Is this one of the two code-less `pg` connection errors? Matching on TEXT is fragile, so it is used ONLY for these
// two cases and must not be copied for ordinary errors.
// `includes` (not `===`) tolerates small prefix/suffix differences between `pg` versions.
// IF OMITTED: the pool timeout from db.ts would not be recognised as "database unavailable".
export function isPgConnectionMessageError(err: unknown): err is Error {
  // `instanceof Error` first: only real errors have a `message`. On a string, `.includes` would crash.
  return err instanceof Error && CODELESS_CONNECTION_MESSAGES.some((text) => err.message.includes(text));
}
