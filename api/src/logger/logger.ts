// PHASE 2: THE ONE AND ONLY LOGGER.
//
// Every file that needs to log imports `logger` from here (or uses `req.log` inside a request).
// Nobody calls console.log any more.
//
// IF THIS FILE DID NOT EXIST: every developer would invent their own console.log format, nothing could be searched
// or filtered by field (level, code, requestId), and there'd be no central place to stop secrets leaking into logs.

import pino from "pino";
import { env } from "../config/envSchema.js";

export const logger = pino({
  // Messages below this severity are dropped.
  // WHY: keeps production logs small and cheap. IF OMITTED: pino defaults to "info" and you can't tune it per environment.
  level: env.LOG_LEVEL,

  // Adds `service` to every line.
  // WHY: when several services write to the same log platform, you can filter by which one produced the line.
  // IF OMITTED: lines from different apps are indistinguishable.
  base: { service: "api" },

  // Prints time as an ISO string ("2026-11-16T10:00:00.000Z") instead of epoch milliseconds.
  // WHY: humans and log platforms both read it correctly. IF OMITTED: you'd see 1763287200000 and have to convert it.
  timestamp: pino.stdTimeFunctions.isoTime,

  // Prints level as a word ("info") instead of a number (30).
  // WHY: readable in raw logs, and works with tools that expect the word. IF OMITTED: you'd see "level":30.
  formatters: {
    level: (label) => ({ level: label }),
  },

  // THE SAFETY NET. Any value found at these paths is replaced with "[Redacted]" before it is written.
  // WHY: even if a developer logs a whole object by accident, secrets never reach the logs
  //      (logs are copied to third-party platforms, kept for months, and read by many people).
  // IF OMITTED: one stray logger.info({ body: req.body }) writes real passwords into your log storage.
  redact: {
    paths: [
      "req.headers.authorization", // bearer tokens / JWTs
      "req.headers.cookie", // session cookies
      "res.headers['set-cookie']", // cookies we send back
      "*.password",
      "*.confirmPassword",
      "*.passwordHash",
      "*.password_hashed",
      // Postgres' `detail` text looks like: Key (email)=(alex@example.com) already exists.  -> contains the user's email (PII).
      // We decided NOT to log emails, so we blank it even if a raw pg error is logged by mistake.
      "err.detail",
      "err.cause.detail",
      "cause.detail",
    ],
    censor: "[Redacted]",
  },
});
