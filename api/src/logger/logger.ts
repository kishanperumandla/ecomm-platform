// PHASE 2: THE ONE AND ONLY LOGGER.
//
// Every file that needs to log imports `logger` from here (or uses `req.log` inside a request).
// Nobody calls console.log any more.
//
// IF THIS FILE DID NOT EXIST: every developer would invent their own console.log format, nothing could be searched
// or filtered by field (level, code, requestId), and there'd be no central place to stop secrets leaking into logs.

import pino from "pino";
import { env } from "../config/envSchema.js";

// One named boolean so the "is this my laptop?" decision is made in exactly one place and read by name below.
// WHY only "development" and not "anything except production": `test` runs (Vitest) should stay plain JSON/quiet, and a
//      mistyped NODE_ENV is already rejected at startup by envSchema.ts, so this value is trustworthy.
// IF OMITTED: you'd repeat `env.NODE_ENV === "development"` in several places and one copy would eventually be wrong.
const isDevelopment = env.NODE_ENV === "development";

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
  // SKIPPED IN DEVELOPMENT ({}): pino-pretty colours and labels the level itself and expects pino's default NUMERIC level.
  //      IF WE KEPT THE WORD FORMATTER IN DEVELOPMENT: pretty output may show the level wrongly (or without colour).
  // In production the word formatter stays, so the JSON that log platforms receive is unchanged.
  formatters: isDevelopment ? {} : { level: (label) => ({ level: label }) },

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

  // PRETTY PRINTING, development only. In every other environment this whole block is absent, so pino writes plain
  // compact JSON lines to stdout (what Docker and log platforms expect).
  // WHY the conditional spread `...(cond ? {...} : {})`: it adds the `transport` key only when needed. Writing
  //      `transport: undefined` would be rejected by `exactOptionalPropertyTypes` in tsconfig.
  // IF PRETTY WERE ALWAYS ON: production would load pino-pretty, which is a devDependency and is NOT installed there,
  //      so the app would crash at startup; and logs would no longer be machine-readable JSON.
  ...(isDevelopment
    ? {
        // A transport runs the printer in a separate worker thread, so formatting never slows down request handling.
        // Redaction (above) still runs BEFORE the line reaches the printer, so secrets are never shown here either.
        transport: {
          // The package that turns JSON lines into readable text. IF OMITTED: pino has no transport to load.
          target: "pino-pretty",
          options: {
            // Coloured level names (INFO yellow-green, ERROR red). IF OMITTED: everything is one colour and harder to scan.
            colorize: true,
            // "SYS:HH:MM:ss" = your LOCAL clock as 09:42:17. IF OMITTED: you see long UTC ISO timestamps and must convert them.
            translateTime: "SYS:HH:MM:ss",
            // Hide fields that are identical on every line on a laptop (process id, machine name, our "api" label).
            // IF OMITTED: each entry is cluttered with three lines of values you already know.
            ignore: "pid,hostname,service",
          },
        },
      }
    : {}),
});
