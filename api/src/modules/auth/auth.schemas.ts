import z from "zod";

// LIMITS BELOW MUST MATCH THE DATABASE (db/migration/users/...create_users.sql). Zod is the friendly first line of defence
// (a 400 with the field name); the DB constraint is the last one. If they disagree, a value that passes zod fails in
// Postgres and the user gets a vaguer error (or a 500).
// Single source of truth: the number lives here ONCE and every schema reuses it.
// IF THE NUMBER WERE WRITTEN IN EACH SCHEMA: changing a column size means hunting for every copy, and one gets forgotten.
const NAME_MAX_LENGTH = 100; // first_name / last_name are VARCHAR(100)
const EMAIL_MAX_LENGTH = 100; // email is VARCHAR(100)

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  // Checked BEFORE the email format so an absurdly long string gets a clear "too long" message.
  // IF OMITTED: a 150-character email passes zod and fails in Postgres (22001), which the API answers with a vague 400
  //      that has no field name.
  .max(EMAIL_MAX_LENGTH, { error: `Email must be ${EMAIL_MAX_LENGTH} characters or less` })
  .pipe(z.email({ error: "Invalid email address" }));

// One reusable rule for first and last names (they were two copies, in two files, that could drift apart).
// `z.string({ error })`: a friendly message when the field is missing or not a string.
// `.trim()`: "  Ana " is stored as "Ana"; the DB check `char_length(trim(first_name)) > 0` rejects blank names.
// `.min(1)`: an empty name is rejected with a field-level message instead of a database error.
// `.max(NAME_MAX_LENGTH)`: matches VARCHAR(100). IF OMITTED: a 120-character name reaches Postgres and fails there.
export const nameSchema = z
  .string({ error: "Name is required" })
  .trim()
  .min(1, { error: "Name is required" })
  .max(NAME_MAX_LENGTH, { error: `Name must be ${NAME_MAX_LENGTH} characters or less` });

export const ageSchema = z
  .number({ error: "Age must be a number" })
  .int({ error: "Age must be a whole number" })
  .min(1, { error: "Age must be at least 1" })
  .max(149, { error: "Age must be 149 or less" });

// 8 is a deliberate floor (OWASP minimum); 72 is bcrypt's hard limit.
export const passwordSchema = z
  .string({ error: "Password is required" })
  .min(8, { error: "Password must be at least 8 characters" })
  .max(72, { error: "Password must be 72 characters or less" })
  // bcrypt reads only the first 72 BYTES, not characters. Accented letters take 2 bytes and emoji take 4, so a password
  // of 40 emoji passes `.max(72)` yet is silently cut off by bcrypt after 18 of them.
  // IF OMITTED: two different long passwords sharing the same first 72 bytes would hash identically, so the extra
  //      characters give a false sense of security.
  .refine((value) => Buffer.byteLength(value, "utf8") <= 72, {
    error: "Password is too long (maximum 72 bytes; accented letters and emoji count as several)",
  });

// NO `role` FIELD HERE, ON PURPOSE. This schema validates what an anonymous visitor may send to the public register
// endpoint. A role in it would let ANYONE create an admin account by sending {"role": "admin"}.
// z.object() silently DROPS keys it doesn't know, so a client that still sends `role` is simply ignored.
// The role is decided by the SERVER (auth.service.ts sets "customer"). Admins are created another way (seed data, an
// admin-only endpoint later).
// IF `role` STAYED: privilege escalation, the most serious kind of bug this API could have.
export const registerInputSchema = z
  .object({
    firstName: nameSchema,
    lastName: nameSchema,
    email: emailSchema,
    age: ageSchema,
    password: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((val) => val.password === val.confirmPassword, {
    error: "Passwords do not match",
    path: ["confirmPassword"],
  });

// LOGIN INPUT. The email goes through emailSchema (trim + lowercase) because the DB stores emails lowercase and the
// lookup compares exactly. IF OMITTED: "Ana@X.com" would never match "ana@x.com" and a real user couldn't log in.
// The password is deliberately NOT passwordSchema: the 8-character rule is for CHOOSING a password. If the rules ever
// change, old users with shorter passwords must still be able to log in, and a "too short" error here would also tell an
// attacker the password policy. We only require a non-empty string and cap the length (bcrypt ignores bytes after 72;
// the cap also stops someone sending a 10 MB "password" to burn CPU).
export const loginInputSchema = z.object({
  email: emailSchema,
  password: z.string({ error: "Password is required" }).min(1, { error: "Password is required" }).max(72, {
    error: "Password must be 72 characters or less",
  }),
});

export type LoginInput = z.infer<typeof loginInputSchema>;

export type RegisterInputBody = z.infer<typeof registerInputSchema>;
export type RegisterInput = Omit<z.infer<typeof registerInputSchema>, "confirmPassword">;
