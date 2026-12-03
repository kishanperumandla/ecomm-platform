import "dotenv/config";
import z from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"), // Ensures a valid URL like http://localhost
  SERVER_PORT: z.coerce.number().int().positive().default(3003),
  CORS_ORIGIN: z.url().default("http://localhost:3000"), // Ensures a valid URL like http://localhost:3000
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  JWT_EXPIRES_IN: z
    .string()
    .regex(/^\d+[smhd]$/, "Use a number plus s, m, h or d, e.g. 15m")
    .default("15m"),
  DB_HOST: z.string().min(1),
  DB_PORT: z.coerce.number().int().positive().default(5432),
  DB_USERNAME: z.string().min(1),
  DB_NAME: z.string().min(1),
  DB_PASSWORD: z.string(), // Allows empty string "" for local trust auth

  // PHASE 2: the minimum severity the logger will print.
  // WHY it is in env: you want "debug" on your laptop and "info"/"warn" in production WITHOUT changing code.
  // WHY .default("info"): existing .env files keep working; nobody is forced to add this variable.
  // IF NOT HERE: the log level would be hard-coded, so you'd have to redeploy code to turn on debug logs during an incident.
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
}).superRefine((values, ctx) => {
  // The placeholder in .env.example is long enough to pass the 32-character rule, and it is PUBLIC (it's in the repo).
  // IF THIS CHECK DID NOT EXIST: copying .env.example to a production server unchanged would start the app happily, and
  //      anyone who reads the repo could sign a token that says "role: admin".
  // Only enforced in production so local development with the example value keeps working.
  if (values.NODE_ENV === "production" && values.JWT_SECRET.toLowerCase().includes("replace-me")) {
    ctx.addIssue({
      code: "custom",
      path: ["JWT_SECRET"],
      message: "JWT_SECRET is still the placeholder from .env.example. Generate a real one: openssl rand -base64 48",
    });
  }
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // Fail fast and loudly: a server that boots with a bad config is worse than one that refuses to boot.
  console.error("Invalid environment configuration:", z.flattenError(parsed.error).fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
