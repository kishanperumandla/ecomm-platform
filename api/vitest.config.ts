import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Which files are tests: every file inside src/ whose name ends in .test.ts.
    // IF THIS WERE MISSING: Vitest would use its default pattern, which also matches *.spec.ts files and files in other
    // folders. Writing it down makes it clear which files are tests.
    include: ["src/**/*.test.ts"],

    // Environment variables for the test run. Vitest sets them BEFORE it loads any test file.
    //
    // WHY THEY ARE NEEDED: src/config/envSchema.ts checks all environment variables the moment it is imported, and calls
    // process.exit(1) if one is missing or wrong. The tests import `app`, and `app` imports envSchema. So the variables must
    // already exist at that moment, or the whole test run stops before the first test starts.
    //
    // ALL VALUES ARE FAKE OR TEST-ONLY. They are not your real settings, so a test can never use your real AWS keys.
    // Values in `env` must be strings, even the numbers.
    env: {
      NODE_ENV: "test",
      SERVER_PORT: "3999",
      CORS_ORIGIN: "http://localhost:3000",
      // envSchema requires at least 32 characters.
      JWT_SECRET: "test-only-secret-that-is-at-least-32-characters-long",
      JWT_EXPIRES_IN: "15m",

      // The database settings point at a database called ecomm_db_test, which does not exist yet (step 2 creates it).
      // WHY THEY POINT THERE ALREADY: tests must never touch ecomm_db, which holds your development data. If a test queries
      // the database by accident, it fails with "database does not exist" instead of changing your real data.
      // The tests in step 1 do not use the database at all.
      DB_HOST: "localhost",
      DB_PORT: "5432",
      DB_USERNAME: "kishanpermand",
      DB_NAME: "ecomm_db_test",
      DB_PASSWORD: "",

      // "silent" turns the logger off, so the test output shows only test results and not hundreds of request log lines.
      LOG_LEVEL: "silent",

      // Fake storage settings. envSchema requires them, but no test in step 1 calls S3.
      // STORAGE_ACCESS_KEY_ID and STORAGE_SECRET_ACCESS_KEY are left out on purpose (they are optional).
      STORAGE_BUCKET: "test-bucket",
      STORAGE_REGION: "us-east-1",
      MEDIA_PUBLIC_BASE_URL: "https://media.example.test",

      // Tells the `dotenv` library (imported at the top of envSchema.ts) to read this file instead of api/.env.
      // /dev/null is an empty file on macOS and Linux, so nothing is loaded.
      // IF THIS LINE WERE MISSING: dotenv would fill every variable that is NOT set above from your real api/.env, for
      // example your real STORAGE_ACCESS_KEY_ID, and the tests could use real AWS keys.
      DOTENV_CONFIG_PATH: "/dev/null",
    },
  },
});
