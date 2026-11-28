// mapTransportError: turns "we got NO usable answer from a dependency" into a 503 AppError, or returns undefined for "not mine".
// Today it covers the database (connection refused, pool timeout, deadlock, shutdown). It is named after the failure LAYER,
// not the dependency, so payment/email adapters in src/integrations/ can reuse it for their own transport failures.
//
// WHY A SEPARATE FILE FROM pgErrors.ts: two different questions with two different owners.
//   - pgErrors.ts        -> "the database ANSWERED and refused our data" (constraints, bad values). Needs the operation
//                           context, so repositories call it.
//   - transportErrors.ts -> "we got NO usable answer". Not tied to any repository or operation, so it needs no context.
//                           The global error handler calls it as a safety net; adapters call it after unwrapping their SDK's error.
//
// The transport checks (isNetworkError ...) are the SHARED part, they live in utils/errors.ts and are reusable by any adapter.

import { AppError } from "../middlewares/app-errors/app.errors.js";
import { isNetworkError, isPgConnectionMessageError, isPgError } from "./errors.js";

// SQLSTATE classes that mean the DATABASE is the problem, not the user's data:
// 08 connection, 40 deadlock/serialization (retryable), 53 out of resources (too many connections),
// 57 operator intervention (shutdown, cancelled query), 58 system error.
const UNAVAILABLE_SQLSTATE_CLASSES = new Set(["08", "40", "53", "57", "58"]);

export function mapTransportError(err: unknown): AppError | undefined {
  const unavailable =
    isNetworkError(err) ||
    isPgConnectionMessageError(err) ||
    (isPgError(err) && UNAVAILABLE_SQLSTATE_CLASSES.has(err.code.slice(0, 2)));

  // IF THIS RETURNED A 503 FOR EVERYTHING: a programming mistake (TypeError ...) would be reported as an outage.
  if (!unavailable) return undefined;

  // Fixed message: the driver's own text can contain host names and ports. The original error stays in `cause` for logs.
  return AppError.serviceUnavailable("SERVICE_UNAVAILABLE", "Service temporarily unavailable. Please try again.", {
    cause: err,
  });
}
