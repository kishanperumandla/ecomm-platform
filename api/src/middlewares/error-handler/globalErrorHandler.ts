// PHASE 1 (1.1, 1.6) + PHASE 2 (logging) + PHASE 3 (requestId in the response).
//
// This is THE ONLY place that decides (a) what the client sees and (b) what gets logged for an error.
// Flow for every error:   1) NORMALIZE it   2) LOG it once, by severity   3) RESPOND once, then stop.
//
// IF THIS HANDLER DID NOT EXIST: Express would send its default HTML error page, leaking stack traces in development
// and giving the frontend no stable error shape.

import { ZodError } from "zod";
import type { NextFunction, Request, Response } from "express";
import { AppError } from "../app-errors/app.errors.js";
import { kindToHttpStatus } from "./http-status.js";
import { isNetworkError, isPgError } from "../../utils/errors.js";
import { mapTransportError } from "../../utils/transportErrors.js";

// The single internal shape every error is converted into before we log and respond.
type NormalizedError = {
  status: number;
  code: string;
  message: string;
  details?: unknown;
};

// Errors thrown by Express' own body parser (express.json) carry `status` (4xx) and a `type` string.
// Type guard so we can read those fields safely.
function isBodyParserError(err: unknown): err is Error & { status: number; type: string } {
  return (
    err instanceof Error &&
    "status" in err &&
    typeof err.status === "number" &&
    err.status >= 400 &&
    err.status < 500 &&
    "type" in err &&
    typeof err.type === "string"
  );
}

// STEP 1: NORMALIZE. Turn "anything that was thrown" into { status, code, message, details }.
function normalize(err: unknown): NormalizedError {
  // Zod validation failure (thrown by the controller's schema.parse).
  if (err instanceof ZodError) {
    return {
      status: 400,
      code: "BAD_REQUEST",
      message: "Invalid Request",
      details: err.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message })),
    };
  }

  // Our own expected errors. kind -> status happens HERE and nowhere else (HTTP layer only).
  if (err instanceof AppError) {
    const normalized: NormalizedError = { status: kindToHttpStatus[err.kind], code: err.code, message: err.message };
    // Only add `details` when present (exactOptionalPropertyTypes forbids assigning undefined to an optional field).
    if (err.details !== undefined) normalized.details = err.details;
    return normalized;
  }

  // Client-caused body problems, e.g. malformed JSON like {"email": "a",}.
  // BEFORE: these fell into the generic 500 branch, so a client typo looked like a broken server and fired 5xx alerts.
  // We use FIXED messages (not err.message) so parser internals are never echoed to the client.
  if (isBodyParserError(err)) {
    if (err.type === "entity.parse.failed") {
      return { status: 400, code: "INVALID_JSON", message: "Request body is not valid JSON" };
    }
    if (err.type === "entity.too.large") {
      return { status: 413, code: "PAYLOAD_TOO_LARGE", message: "Request body is too large" };
    }
    return { status: err.status, code: "BAD_REQUEST", message: "Invalid Request" };
  }

  // EVERYTHING ELSE = unexpected (a bug, DB outage...). The client gets a deliberately vague message.
  // IF WE ECHOED err.message: internals (table names, SQL fragments, file paths) would leak to attackers.
  return { status: 500, code: "INTERNAL_SERVER_ERROR", message: "Something went wrong" };
}

// Builds a SMALL, SAFE description of an error's `cause` for logs.
// For Postgres errors we deliberately keep only code/constraint/table and DROP `detail` (it contains the user's email).
// IF WE LOGGED THE RAW CAUSE: the email (PII) and a huge stack/object dump would land in the log storage.
function describeCause(cause: unknown) {
  if (cause === undefined) return undefined;
  if (isPgError(cause)) {
    return { pgCode: cause.code, constraint: cause.constraint, table: cause.table };
  }
  // Network errors (ECONNREFUSED ...) have no SQLSTATE but their `code` is exactly what you search for during an outage.
  // IF OMITTED: a 503 caused by "connection refused" logs only a generic name and message, so you can't filter by code.
  if (isNetworkError(cause)) return { name: cause.name, code: cause.code, message: cause.message };
  if (cause instanceof Error) return { name: cause.name, message: cause.message };
  return { value: String(cause) };
}

// Chooses the log severity. Severity is about "does a human need to look at this?", not just the HTTP status.
//  - 5xx            -> "error": something is broken, investigate.
//  - 401            -> "warn": could be an attack pattern (credential stuffing), worth watching.
//  - other 4xx      -> "info": the system worked correctly; the client asked for something not allowed.
// IF EVERYTHING WERE "error": a burst of mistyped emails would page the on-call engineer, and real outages would be
//      lost in the noise ("alert fatigue").
function levelFor(status: number): "error" | "warn" | "info" {
  if (status >= 500) return "error";
  if (status === 401 || status === 429) return "warn";
  return "info";
}

// The signature MUST have exactly 4 parameters: Express recognises an error handler by `function.length === 4`.
// `_req` has an underscore only to say "unused"; it must still exist so `res` and `next` sit in the right positions.
// `req` is used now (for the request id and request-scoped logger), so it has no underscore.
export function globalErrorHandler(err: unknown, req: Request, res: Response, next: NextFunction) {
  // If a response is already partly sent we cannot send a new one. Delegate to Express' default handler, which
  // closes the connection safely. IF REMOVED: trying to send a second response throws "headers already sent".
  if (res.headersSent) {
    next(err);
    return;
  }

  // Database errors are translated BEFORE they get here, by query() in db.ts. This handler does not know Postgres rules.
  //  - Already an AppError: leave it alone (the database client or an integration adapter already chose its meaning).
  //    FUTURE: payment/email adapters in src/integrations/ throw AppErrors themselves, so this handler never learns about
  //    Stripe or SMTP. Do NOT add provider-specific checks here.
  //  - mapTransportError: LAST-RESORT NET for a raw "no answer" error (ECONNREFUSED, timeout) that skipped every client
  //    wrapper, e.g. a future pool.connect() transaction. It is generic (Node error codes), so it is safe for any service.
  //    IF OMITTED: such an error would answer "500 Something went wrong" instead of a 503 telling the client to retry.
  //  - Anything else stays as it is: normalize() falls through to the generic 500 (a bug, logged loudly with its cause).
  // IF mapPgError WERE STILL HERE: Postgres rules would be applied twice, in db.ts and again here, and the handler would
  //      know a specific database.
  const known = err instanceof AppError ? err : (mapTransportError(err) ?? err);

  // From here on we use `known` (not `err`) so the response AND the log describe the same, translated error.
  const normalized = normalize(known);
  const level = levelFor(normalized.status);

  // STEP 2: LOG ONCE. `req.log` is the pino-http child logger: every line it writes automatically carries this
  // request's id. IF WE USED THE GLOBAL LOGGER: we couldn't tell which request produced the line.
  const logFields: Record<string, unknown> = {
    status: normalized.status,
    code: normalized.code,
  };
  if (known instanceof AppError) {
    // Expected error: a short summary of the cause is enough. No stack trace (it's normal business behaviour).
    // For an untranslated database bug (e.g. 42P01 after a bad deploy), query() wrapped the raw error as the `cause`, so this
    // line also logs its pgCode/constraint/table (describeCause drops `detail`, which holds row values like the email).
    // That is why there is NO separate `isPgError(known)` branch here any more: it could never match, since every
    // database error reaches this point as an AppError.
    logFields.cause = describeCause(known.cause);
    // Safe facts the adapter attached (e.g. { dependency: "postgres" }). Nested under `context`, not spread into the top
    // level, so a provider field can never overwrite `status` or `code`.
    // IF THIS LINE WERE MISSING: logContext would be set but never appear in the logs.
    if (known.logContext) logFields.context = known.logContext;
  }
  if (level === "error") {
    // Unexpected error: log the FULL error including stack so a developer can find the bug.
    // `err` is the key pino's error serializer recognises. Redaction in logger.ts strips `err.detail`.
    // For a translated error this is the AppError; its `cause` still holds the original pg/network error.
    logFields.err = known;
  }
  req.log[level](logFields, normalized.message);

  // STEP 3: RESPOND ONCE with a fixed envelope, then return. Every error now has the same shape, so the frontend
  // needs one error-parsing function. `requestId` lets a user quote it to support so you can find the exact logs.
  // IF `requestId` WERE MISSING: you couldn't connect a user's report to the log line.
  res.status(normalized.status).json({
    code: normalized.code,
    message: normalized.message,
    ...(normalized.details !== undefined ? { details: normalized.details } : {}),
    requestId: String(req.id),
  });
}
