// Pool limits. Named constants so the numbers have a meaning and a single place to change them.
const POOL_MAX_CONNECTIONS = 10; // most simultaneous DB connections this process may open
const POOL_IDLE_TIMEOUT_MS = 30_000; // close a connection that sat unused for 30 s
const POOL_CONNECT_TIMEOUT_MS = 5_000; // give up waiting for a free connection after 5 s

// `type` imports (QueryResult, QueryResultRow, PgContext) are erased at build time. tsconfig has `verbatimModuleSyntax`,
// which REQUIRES the `type` keyword for names that are only types.
// IF `type` WERE MISSING: the project fails to compile with an "imported using import type" error.
import { Pool, type QueryResult, type QueryResultRow } from "pg";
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

// THE database client: every repository runs its SQL through this function instead of calling `pool.query` directly.
// It is the database's "adapter": the one place that translates database failures into AppError, so repositories carry no
// try/catch of their own. Payment/email clients in src/integrations/ follow the same idea, one translating wrapper per system.
// IF REPOSITORIES CALLED pool.query DIRECTLY: each one would repeat a try/catch, and a repository that forgot it would answer a
//      duplicate email with "500 Something went wrong".
//
// `<T extends QueryResultRow = QueryResultRow>`: lets the caller write query<UserRow>(...) and get typed `result.rows`.
//      `pg` requires the row type to extend QueryResultRow. The default keeps a call without a type argument compiling.
//      IF OMITTED: `result.rows` would be `any`, switching off type checking on every database result.
// `values?`: optional because queries like "SELECT 1" have no parameters.
// `context = {}`: what the repository was doing ("create", "delete" ...); the same foreign-key error means different things
//      per operation (see pgErrors.ts). IF OMITTED: the wrapper could not tell a bad INSERT reference from a blocked DELETE.
export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  values?: unknown[],
  context: PgContext = {},
): Promise<QueryResult<T>> {
  try {
    // `await` INSIDE the try is essential: `return pool.query(...)` without it hands back the promise, a rejection happens
    // AFTER we left the try block, and the catch below never runs.
    // IF THE `await` WERE MISSING: no error would ever be translated, and everything would be a generic 500.
    return await pool.query<T>(text, values);
  } catch (err) {
    // 1) mapTransportError FIRST: outages (connection refused, pool timeout, deadlock) have no SQLSTATE, so mapPgError
    //    would ignore them. IF SECOND OR OMITTED: a database outage skips every rule and becomes a generic 500.
    // 2) mapPgError: the database ANSWERED and refused the data (duplicate email, bad value). Gets the repository's context.
    // `translated` is a named variable so "a translator recognised it" and "nothing did" are two clearly separate paths.
    const translated = mapTransportError(err) ?? mapPgError(err, context);
    // Recognised: throw the translated AppError as it is (409 duplicate email, 503 outage ...).
    // IF THIS LINE WERE MISSING: execution would fall to the 500 below and every translated error would become a 500.
    if (translated) throw translated;

    // 3) Nothing recognised it: a bug (missing table 42P01, NOT NULL violation 23502, a TypeError ...). We still wrap it
    //    in an AppError, instead of rethrowing the raw error, so the handler logs it through its ONE AppError path.
    //    - code/message match the handler's own generic 500, so the client sees exactly the same response as before.
    //      IF DIFFERENT: the frontend would meet a new error shape for unknown bugs.
    //    - `cause: err` keeps the original error for the log. IF OMITTED: the real reason for the 500 is lost.
    //    - `logContext: { dependency }` says WHICH system failed. IF OMITTED: you cannot filter logs by dependency.
    // IF WE RETHROW THE RAW ERROR (`?? err`): the handler needs a pg-specific `isPgError` branch to log its SQLSTATE, and
    //      every future adapter would need its own such branch.
    throw AppError.internal("INTERNAL_SERVER_ERROR", "Something went wrong", {
      cause: err,
      logContext: { dependency: "postgres" },
    });
  }
}
