import { hostname } from "node:os";

import { Pool } from "pg";
import { env } from "./config/envShema.js";

export const pool = new Pool({
  host: env.DB_HOST,
  port: env.DB_PORT,
  user: env.DB_USERNAME,
  database: env.DB_NAME,
  password: env.DB_PASSWORD || undefined,
});
