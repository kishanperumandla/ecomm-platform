// PHASE 3: REQUEST ID + per-request logger.
//
// pino-http does three things for every incoming request:
//   1. gives it an id (`req.id`),
//   2. creates a child logger `req.log` that stamps that id on every line,
//   3. writes one "request completed" line with status and duration when the response finishes.
//
// MUST BE REGISTERED FIRST in app.ts (before express.json and the routes), so even errors thrown by the body
// parser already have an id and a logger. IF REGISTERED LATER: early errors would crash the handler (`req.log` undefined).

import { randomUUID } from "node:crypto";
import { pinoHttp } from "pino-http";
import { logger } from "../../logger/logger.js";

// A client-supplied id is accepted only if it is short and made of safe characters.
// WHY: a client could otherwise send a 5 MB string (log bloat) or newlines/quotes (log injection / forged log lines).
// IF WE TRUSTED ANY VALUE: attackers could pollute or forge your logs.
const SAFE_REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;

export const httpLogger = pinoHttp({
  // Reuse the shared logger so the same level, redaction and format apply to request logs.
  // IF OMITTED: pino-http would create its own logger and ignore your redaction rules.
  logger,

  genReqId: (req, res) => {
    const incoming = req.headers["x-request-id"];
    // Headers can be string | string[] | undefined; only a valid single string is accepted.
    const id = typeof incoming === "string" && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
    // Send the id back in a response header so API clients/gateways can log it on their side too.
    // IF OMITTED: successful requests would have no id for the client to report.
    res.setHeader("X-Request-Id", id);
    return id;
  },

  // The "request completed" access line is always `info`. Error DETAILS are logged by the global error handler,
  // so keeping this line at info avoids logging the same failure twice at error level.
  // IF LEFT AT THE DEFAULT: a 409 would log at "warn" here AND at "info" in the handler: two lines for one event.
  customLogLevel: () => "info",

  // The per-request child logger (`req.log`) then stamps only the request id on its lines, not the whole serialized
  // request (headers, IP...). The one "request completed" line still contains the full request/response details.
  // IF OMITTED: every log line repeats ~15 request fields: huge, noisy and more sensitive data stored than needed.
  quietReqLogger: true,
});
