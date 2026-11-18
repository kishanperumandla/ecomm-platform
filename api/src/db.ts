import { hostname } from "node:os";

import { Pool } from "pg";
import { env } from "./config/envSchema.js";
import { logger } from "./logger/logger.js";

export const pool = new Pool({
  host: env.DB_HOST,
  port: env.DB_PORT,
  user: env.DB_USERNAME,
  database: env.DB_NAME,
  password: env.DB_PASSWORD || undefined,
});

// PHASE 4: errors on IDLE pooled connections (e.g. the DB restarts, network drops) are emitted on the pool itself.
// IF THERE IS NO LISTENER: Node treats an unhandled 'error' event as fatal and the whole API crashes even though no
// request was running. With the listener we log it; the pool discards the bad connection and creates a new one.
pool.on("error", (err) => {
  logger.error({ err }, "Unexpected error on an idle database connection");
});
