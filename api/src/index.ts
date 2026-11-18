// PHASE 4: PROCESS SAFETY + GRACEFUL SHUTDOWN.
//
// Normal errors are handled by the Express error handler. This file handles what that CANNOT reach:
//  - crashes outside a request (timers, startup, forgotten `await`s),
//  - the operating system asking the process to stop (deploys, Ctrl+C, container stop).

import app from "./app.js";
import { env } from "./config/envSchema.js";
import { logger } from "./logger/logger.js";
import { pool } from "./db.js";

// Keep the server object (BEFORE it was thrown away). We need it to stop accepting connections later.
// IF NOT STORED: we can't call server.close(), so shutdown would just kill in-flight requests.
const server = app.listen(env.SERVER_PORT, () => {
  logger.info({ port: env.SERVER_PORT }, "🟢 SERVER is listening");
});

// Startup failures such as "port already in use" are emitted as an 'error' event.
// IF NOT HANDLED: Node crashes with a raw stack trace that never reaches your structured logs.
server.on("error", (err) => {
  logger.fatal({ err }, "Server failed to start");
  process.exit(1);
});

// Guard so two signals at once (e.g. Ctrl+C twice) don't run the shutdown twice.
let shuttingDown = false;

async function shutdown(reason: string, exitCode: number) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ reason }, "Shutdown started");

  // Safety timer: if something hangs (a stuck request), force-exit after 10s instead of waiting forever.
  // IF OMITTED: a single hung connection can keep the old process alive and block a deploy.
  // .unref() means this timer alone won't keep the process alive once everything else has finished.
  const forceExit = setTimeout(() => {
    logger.fatal("Graceful shutdown timed out, forcing exit");
    process.exit(1);
  }, 10_000);
  forceExit.unref();

  // 1) Stop accepting NEW requests; wait for in-flight ones to finish, then run the callback.
  //    IF WE JUST process.exit(): requests being processed are cut off mid-way (users see errors on every deploy).
  server.close(async (closeErr) => {
    if (closeErr) logger.error({ err: closeErr }, "Error while closing the HTTP server");
    try {
      // 2) Close the Postgres pool so connections are released cleanly.
      //    IF SKIPPED: connections are left half-open on the DB server until it times them out,
      //    which can exhaust max_connections after repeated restarts.
      await pool.end();
    } catch (err) {
      logger.error({ err }, "Error while closing the database pool");
    }
    // 3) Exit with the right code so the process manager knows if this was a clean stop (0) or a crash (non-zero).
    process.exit(closeErr ? 1 : exitCode);
  });

  // Idle keep-alive connections would otherwise make server.close() wait until they time out.
  server.closeIdleConnections();
}

// The OS politely asks us to stop (deploys, `docker stop`, Ctrl+C in dev). Exit code 0 = clean.
process.on("SIGTERM", () => void shutdown("SIGTERM", 0));
process.on("SIGINT", () => void shutdown("SIGINT", 0));

// LAST-RESORT NETS: a bug escaped every try/catch and every Express handler.
// We log at `fatal` and then shut down, NEVER continue running: after an uncaught exception the process may be in an
// inconsistent state (half-updated memory, leaked locks). The process manager (Docker/PM2/systemd) restarts a clean one.
// IF NOT REGISTERED: Node prints a raw stack to stderr (not in your structured logs) or, for unhandled rejections,
// behaves differently across versions, and you may never be alerted.
process.on("uncaughtException", (err) => {
  logger.fatal({ err }, "Uncaught exception");
  void shutdown("uncaughtException", 1);
});
process.on("unhandledRejection", (reason) => {
  logger.fatal({ err: reason }, "Unhandled promise rejection");
  void shutdown("unhandledRejection", 1);
});
