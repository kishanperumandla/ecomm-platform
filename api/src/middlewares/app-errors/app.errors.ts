// PHASE 1 (steps 1.2): AppError no longer knows anything about HTTP.
//
// BEFORE: AppError stored `status: number` (400, 404, 409...). That is an HTTP idea.
// PROBLEM: a background job, a CLI or a queue consumer that hits "duplicate email" would be holding a "409"
//          which means nothing to them.
// NOW: AppError stores a transport-neutral `kind`. ONLY the HTTP layer (the global error handler) turns a kind into a
//      status number. A future queue consumer can turn the same kind into "retry" or "send to dead-letter queue".

// A closed list of categories (a TypeScript "string union").
// WHY a union and not a plain string: a typo like "CONFLCT" becomes a compile error instead of a silent bug,
//      and the status map in the HTTP layer is forced to handle every kind (see http-status.ts).
// IF IT WERE `string`: typos compile fine and some errors would silently become 500s.
export type ErrorKind = "INVALID" | "UNAUTHENTICATED" | "NOT_FOUND" | "CONFLICT";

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
    // Category of the problem, with NO HTTP meaning.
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

  // Client sent something unacceptable that is not a Zod validation failure.
  static badRequest(code: string, message: string, opts: AppErrorOptions = {}) {
    return new AppError("INVALID", code, message, opts.details, opts.cause);
  }

  // Missing or invalid credentials.
  static unAuthorised(code: string, message: string, opts: AppErrorOptions = {}) {
    return new AppError("UNAUTHENTICATED", code, message, opts.details, opts.cause);
  }

  // The thing asked for does not exist.
  static notFound(code: string, message: string, opts: AppErrorOptions = {}) {
    return new AppError("NOT_FOUND", code, message, opts.details, opts.cause);
  }

  // The request clashes with existing data (e.g. duplicate email).
  static conflict(code: string, message: string, opts: AppErrorOptions = {}) {
    return new AppError("CONFLICT", code, message, opts.details, opts.cause);
  }
}
