// PHASE 1 (step 1.4): a TYPE GUARD for Postgres errors.
//
// BEFORE: isPgError returned a plain boolean, so after `if (isPgError(err, "23505"))` TypeScript still thought `err`
//         was `unknown`/`Error`, and `err.constraint` was a compile error.
// NOW: the return type `err is PgError` tells TypeScript "if this returns true, treat err as PgError".
// IF IT STAYED A BOOLEAN: you'd have to write `(err as any).constraint`, which switches off type checking exactly
//         where mistakes are most likely.

// The subset of node-postgres error fields we actually use.
export type PgError = Error & {
  code: string; // 5-character SQLSTATE, e.g. "23505" = unique_violation
  constraint?: string; // name of the violated constraint, e.g. "users_email_key"
  table?: string;
  detail?: string; // WARNING: contains row values (e.g. the email). Never send to clients, never log.
};

// `expectedCode` is optional: omit it to mean "any Postgres error".
export function isPgError(err: unknown, expectedCode?: string): err is PgError {
  return (
    err instanceof Error &&
    "code" in err &&
    typeof err.code === "string" &&
    (expectedCode === undefined || err.code === expectedCode)
  );
}
