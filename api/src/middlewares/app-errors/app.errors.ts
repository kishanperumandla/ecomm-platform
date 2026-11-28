// PHASE 1 (steps 1.2): AppError no longer carries an HTTP status NUMBER.
//
// BEFORE: AppError stored `status: number` (400, 404, 409...). That is an HTTP idea.
// PROBLEM: a background job, a CLI or a queue consumer that hits "duplicate email" would be holding a "409"
//          which means nothing to them.
// NOW: AppError stores a `kind`, a well-known NAME (BAD_REQUEST, NOT_FOUND, CONFLICT...). The names deliberately
//      mirror the standard HTTP reason phrases because every developer already knows them, but the actual NUMBERS
//      live in exactly one place: middlewares/error-handler/http-status.ts. A future queue consumer can map the same
//      kind to "retry" or "send to dead-letter queue" instead.

// A closed list of categories (a TypeScript "string union").
// WHY a union and not a plain string: a typo like "CONFLCT" becomes a compile error instead of a silent bug,
//      and the status map in http-status.ts is forced to handle every kind (it won't compile if one is missing).
// IF IT WERE `string`: typos compile fine and some errors would silently become 500s.
//
// Adding a new kind later = 3 steps: add the name here, add its number in http-status.ts, add a factory below.
export type ErrorKind =
  | "BAD_REQUEST" // 400 - the request itself is wrong or unacceptable
  | "UNAUTHORIZED" // 401 - not logged in / bad credentials (HTTP's name is misleading: it really means "unauthenticated")
  | "FORBIDDEN" // 403 - logged in, but not allowed to do this
  | "NOT_FOUND" // 404 - the thing asked for does not exist
  | "CONFLICT" // 409 - clashes with existing data (e.g. duplicate email)
  | "UNPROCESSABLE_ENTITY" // 422 - well-formed request, but breaks a business rule (e.g. "age must be 18+")
  | "TOO_MANY_REQUESTS" // 429 - rate limit exceeded
  | "INTERNAL_SERVER_ERROR" // 500 - an internal failure we detected and report deliberately
  | "SERVICE_UNAVAILABLE" // 503 - a dependency we need (DB, payment provider) is down
  | "BAD_GATEWAY" // 502 - an external service answered with something we cannot use (its own 5xx, garbage response)
  | "GATEWAY_TIMEOUT"; // 504 - an external service did not answer in time (for payments: the outcome may be UNKNOWN)

// Optional extras every factory accepts.
//  - details: client-SAFE information (e.g. which field is wrong). It IS sent to the client.
//  - cause:   the ORIGINAL error (e.g. the raw pg error). It is NEVER sent to the client, only logged.
// WHY two separate fields: it keeps "what the user may see" apart from "what only developers may see".
// IF MERGED: you'd either leak the raw database error to clients or lose it and be unable to debug.
export type AppErrorOptions = {
  details?: unknown;
  cause?: unknown;
};

export class AppError extends Error {
  constructor(
    // Category of the problem, with NO HTTP number attached.
    public readonly kind: ErrorKind,
    // Stable machine-readable code ("EMAIL_DUPLICATE"). Frontends branch on this, so never change it casually.
    // IF IT WERE ONLY `message`: the frontend would have to compare human text, which breaks when wording changes.
    public readonly code: string,
    // Human-readable text that is safe to show to the user.
    message: string,
    // Client-safe extra data (see AppErrorOptions).
    public readonly details?: unknown,
    // Original error, kept for logging only. Stored through the built-in Error `cause` mechanism (see super call).
    cause?: unknown,
  ) {
    // Passing `cause` to super() puts it on `this.cause`, the standard JS place for "the error that caused this one".
    // We only pass the options object when a cause exists, because `exactOptionalPropertyTypes` is on in tsconfig.
    // IF WE DID NOT PASS IT: the original pg error is lost the moment we throw AppError (the root problem we found).
    super(message, cause === undefined ? undefined : { cause });
    // Makes stack traces and logs show "AppError" instead of the generic "Error".
    this.name = "AppError";
  }

  // The factories below build the object from options; each one fixes the `kind` so callers can't pick a wrong one.
  // `opts = {}` means callers can omit the third argument entirely.

  // 400: the client sent something unacceptable that is not a Zod validation failure.
  static badRequest(code: string, message: string, opts: AppErrorOptions = {}) {
    return new AppError("BAD_REQUEST", code, message, opts.details, opts.cause);
  }

  // 401: missing or invalid credentials ("who are you?").
  static unAuthorised(code: string, message: string, opts: AppErrorOptions = {}) {
    return new AppError("UNAUTHORIZED", code, message, opts.details, opts.cause);
  }

  // 403: credentials are fine, but this user may not do this ("I know who you are, and no").
  static forbidden(code: string, message: string, opts: AppErrorOptions = {}) {
    return new AppError("FORBIDDEN", code, message, opts.details, opts.cause);
  }

  // 404: the thing asked for does not exist.
  static notFound(code: string, message: string, opts: AppErrorOptions = {}) {
    return new AppError("NOT_FOUND", code, message, opts.details, opts.cause);
  }

  // 409: the request clashes with existing data (e.g. duplicate email).
  static conflict(code: string, message: string, opts: AppErrorOptions = {}) {
    return new AppError("CONFLICT", code, message, opts.details, opts.cause);
  }

  // 422: syntactically fine, but violates a business rule.
  static unprocessable(code: string, message: string, opts: AppErrorOptions = {}) {
    return new AppError("UNPROCESSABLE_ENTITY", code, message, opts.details, opts.cause);
  }

  // 429: the caller is sending too many requests (use with a rate limiter later).
  static tooManyRequests(code: string, message: string, opts: AppErrorOptions = {}) {
    return new AppError("TOO_MANY_REQUESTS", code, message, opts.details, opts.cause);
  }

  // 500: an internal failure we recognise and want to report deliberately (the message is still shown to the
  // client, so keep it generic; put the real reason in `cause`, which is only logged).
  static internal(code: string, message: string, opts: AppErrorOptions = {}) {
    return new AppError("INTERNAL_SERVER_ERROR", code, message, opts.details, opts.cause);
  }

  // 503: something we depend on (database, third-party API) is unavailable right now.
  static serviceUnavailable(code: string, message: string, opts: AppErrorOptions = {}) {
    return new AppError("SERVICE_UNAVAILABLE", code, message, opts.details, opts.cause);
  }

  // 502: an external service replied, but with an error or response we cannot use (used by src/integrations/ adapters).
  static badGateway(code: string, message: string, opts: AppErrorOptions = {}) {
    return new AppError("BAD_GATEWAY", code, message, opts.details, opts.cause);
  }

  // 504: an external service did not reply in time (used by src/integrations/ adapters).
  static gatewayTimeout(code: string, message: string, opts: AppErrorOptions = {}) {
    return new AppError("GATEWAY_TIMEOUT", code, message, opts.details, opts.cause);
  }
}
