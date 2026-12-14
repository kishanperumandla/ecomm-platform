// Pool limits. Named constants so the numbers have a meaning and a single place to change them.
const POOL_MAX_CONNECTIONS = 10; // most simultaneous DB connections this process may open
const POOL_IDLE_TIMEOUT_MS = 30_000; // close a connection that sat unused for 30 s
const POOL_CONNECT_TIMEOUT_MS = 5_000; // give up waiting for a free connection after 5 s

// `type` imports (QueryResult, QueryResultRow, PgContext) are erased at build time. tsconfig has `verbatimModuleSyntax`,
// which REQUIRES the `type` keyword for names that are only types.
// IF `type` WERE MISSING: the project fails to compile with an "imported using import type" error.
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";
import { env } from "./config/envSchema.js";
import { logger } from "./logger/logger.js";
// The two translators the wrapper below applies. db.ts imports from utils/, so utils/ must NEVER import db.ts (a cycle).
import { mapTransportError } from "./utils/transportErrors.js";
import { mapPgError, type PgContext } from "./utils/pgErrors.js";
// Needed to build the fallback error below. IF MISSING: the file does not compile (AppError is not defined).
import { AppError } from "./middlewares/app-errors/app.errors.js";

export const pool = new Pool({
  host: env.DB_HOST,
  port: env.DB_PORT,
  user: env.DB_USERNAME,
  database: env.DB_NAME,
  password: env.DB_PASSWORD || undefined,

  max: POOL_MAX_CONNECTIONS,
  idleTimeoutMillis: POOL_IDLE_TIMEOUT_MS,
  connectionTimeoutMillis: POOL_CONNECT_TIMEOUT_MS,
});

// PHASE 4: errors on IDLE pooled connections (e.g. the DB restarts, network drops) are emitted on the pool itself.
// IF THERE IS NO LISTENER: Node treats an unhandled 'error' event as fatal and the whole API crashes even though no
// request was running. With the listener we log it; the pool discards the bad connection and creates a new one.
pool.on("error", (err) => {
  logger.error({ err }, "Unexpected error on an idle database connection");
});

// Turns any error thrown while talking to Postgres into an AppError.
// It is the body of the old query() catch block, moved into a function because query() and withTransaction() both need it.
// Order matters: outages first (they have no SQLSTATE code), then database refusals, then "nothing recognised it".
// IF THIS FUNCTION DID NOT EXIST: withTransaction would need its own copy of these steps, and a later change (a new kind
// of error) would have to be made in two places.
function toAppError(err: unknown, context: PgContext = {}): AppError {
  // 1) mapTransportError FIRST: outages (connection refused, pool timeout, deadlock) have no SQLSTATE, so mapPgError would
  //    ignore them. IF SECOND OR OMITTED: a database outage skips every rule and becomes a generic 500.
  // 2) mapPgError: the database ANSWERED and refused the data (duplicate email, bad value). It gets the repository's context.
  const translated = mapTransportError(err) ?? mapPgError(err, context);
  if (translated) return translated;

  // 3) Nothing recognised it: a bug (missing table 42P01, NOT NULL violation 23502, a TypeError ...). It is still wrapped in an
  //    AppError so the global handler logs it through its ONE AppError path.
  //    - code/message match the handler's own generic 500, so the client sees the same response as before.
  //    - `cause: err` keeps the original error for the log. IF OMITTED: the real reason for the 500 is lost.
  //    - `logContext: { dependency }` says WHICH system failed. IF OMITTED: you cannot filter logs by dependency.
  return AppError.internal("INTERNAL_SERVER_ERROR", "Something went wrong", {
    cause: err,
    logContext: { dependency: "postgres" },
  });
}

// THE database client for single statements: every repository runs its SQL through this function instead of calling
// `pool.query` directly. It is the one place that translates database failures into AppError, so repositories carry no
// try/catch of their own.
// It uses the pool, so each call may run on a different connection. That is fine for ONE statement. Statements that must
// succeed or fail together use withTransaction (below) instead.
// `<T extends QueryResultRow = QueryResultRow>` lets the caller write query<UserRow>(...) and get `result.rows` typed as UserRow[].
// IF OMITTED: `result.rows` would be `any`, which switches off type checking on every database result.
// `await` INSIDE the try is essential: without it the rejected promise is returned after we left the try block, and the
// catch never runs, so no error would be translated.
export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  values?: unknown[],
  context: PgContext = {},
): Promise<QueryResult<T>> {
  try {
    return await pool.query<T>(text, values);
  } catch (err) {
    throw toAppError(err, context);
  }
}

// A name for "one database connection reserved for the whole length of one transaction".
// It is the pg library's PoolClient type under a clearer name. Repository functions that run inside a transaction take one
// as their first parameter and call connection.query(...) on it.
// IF THEY CALLED THE NORMAL query() INSTEAD: that statement would run on another connection, outside the transaction,
// and a ROLLBACK would not undo it.
export type DbConnection = PoolClient;

// Runs `work` inside one transaction.
//   - `work` returns normally -> COMMIT (keep every change) and return what `work` returned.
//   - `work` throws           -> ROLLBACK (undo every change since BEGIN) and throw the error again.
// `context` is passed to the error translation when a database error happens, for example { operation: "create" }.
export async function withTransaction<Result>(
  work: (connection: DbConnection) => Promise<Result>,
  context: PgContext = {},
): Promise<Result> {
  // 1. Take one connection from the pool. This can fail (database down, or all 10 connections busy for 5 seconds),
  //    so the failure is translated like any other (a 503, not a crash).
  let connection: DbConnection;
  try {
    connection = await pool.connect();
  } catch (err) {
    throw toAppError(err);
  }

  // Becomes true only if the ROLLBACK itself fails. It is used in `finally` below.
  let connectionIsBroken = false;
  try {
    await connection.query("BEGIN"); // 2. start the transaction on this connection
    const result = await work(connection); // 3. run the caller's code on the same connection
    await connection.query("COMMIT"); // 4. everything worked: make all changes permanent
    return result;
  } catch (err) {
    // 5. Something failed: undo every change since BEGIN.
    //    IF THE ROLLBACK WERE MISSING: the connection would return to the pool inside an unfinished transaction. After one
    //    failed statement, Postgres refuses every further statement on that connection until a ROLLBACK, so the next request
    //    that received this connection would fail.
    try {
      await connection.query("ROLLBACK");
    } catch (rollbackErr) {
      logger.error({ err: rollbackErr }, "ROLLBACK failed; discarding this database connection");
      connectionIsBroken = true;
    }
    // An AppError thrown by our own code inside `work` (for example INSUFFICIENT_STOCK) is thrown again unchanged.
    // IF THIS CHECK WERE MISSING: toAppError would treat it as an unknown bug and turn it into a 500.
    // Any other error (a raw database error such as a duplicate key) is translated here, once.
    throw err instanceof AppError ? err : toAppError(err, context);
  } finally {
    // 6. Always give the connection back, on success and on failure.
    //    IF THIS WERE MISSING: every failed order would keep one connection forever, and after 10 failures every request in
    //    the API would wait 5 seconds and fail.
    //    release(true) closes the connection instead of returning it to the pool, so a broken connection is never reused.
    connection.release(connectionIsBroken);
  }
}
