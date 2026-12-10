import "dotenv/config";
import z from "zod";

const envSchema = z
  .object({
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
    // Which bucket and where it lives. Required: without them the first upload would fail minutes after startup, in front of a user.
    // IF THEY WERE OPTIONAL: a typo in .env would be discovered by an admin staring at a broken upload button.
    STORAGE_BUCKET: z.string().min(3),
    STORAGE_REGION: z.string().min(1),

    // Optional on purpose: in production the server uses an IAM ROLE and has no keys. When they're absent, the AWS SDK
    // looks for credentials in its normal places (role, ~/.aws), so the same code works everywhere.
    // IF THEY WERE REQUIRED: you couldn't deploy with a role, the safer setup.
    STORAGE_ACCESS_KEY_ID: z.string().min(1).optional(),
    STORAGE_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    // The public address that serves the images (the CloudFront domain). It is joined with an image's object key to build
    // the image URL that is returned in API responses.
    // IT IS REQUIRED: the same reasoning as STORAGE_BUCKET. IF IT WERE OPTIONAL: a missing value would only show up when a
    // product response is built, as image URLs that start with the text "undefined".
    // z.url() rejects text that is not a URL (for example a missing "https://").
    // .transform removes any trailing slashes, so a value written as "https://x.cloudfront.net/" gives the same result as
    // "https://x.cloudfront.net". IF THE TRANSFORM WERE MISSING: publicUrl() would produce "https://x.cloudfront.net//products/...".
    MEDIA_PUBLIC_BASE_URL: z.url().transform((value) => value.replace(/\/+$/, "")),
  })
  .superRefine((values, ctx) => {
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
    if (Boolean(values.STORAGE_ACCESS_KEY_ID) !== Boolean(values.STORAGE_SECRET_ACCESS_KEY)) {
      ctx.addIssue({
        code: "custom",
        path: ["STORAGE_SECRET_ACCESS_KEY"],
        message: "Set both STORAGE_ACCESS_KEY_ID and STORAGE_SECRET_ACCESS_KEY, or neither.",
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
