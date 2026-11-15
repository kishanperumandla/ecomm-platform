import "dotenv/config";
import z from "zod";

const envSchema = z.object({
  SERVER_HOST: z.string(), // Ensures a valid URL like http://localhost
  SERVER_PORT: z.coerce.number().int().positive().default(3003),
  JWT_TOKEN: z.string().min(1, "JWT_TOKEN is required"),
  DB_HOST: z.string().min(1),
  DB_PORT: z.coerce.number().int().positive().default(5432),
  DB_USERNAME: z.string().min(1),
  DB_NAME: z.string().min(1),
  DB_PASSWORD: z.string(), // Allows empty string "" for local trust auth
});

export function getEnv() {}

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // Fail fast and loudly: a server that boots with a bad config is worse than one that refuses to boot.
  console.error("Invalid environment configuration:", z.flattenError(parsed.error).fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

// SERVER_HOST=http://localhost
// SERVER_PORT=3003

// # JWT
// JWT_TOKEN=my-jwt-secret

// # DB
// DB_HOST=localhost
// DB_PORT=5432
// DB_USERNAME=kishanpermand
// DB_NAME=ecomm_db
// DB_PASSWORD=
