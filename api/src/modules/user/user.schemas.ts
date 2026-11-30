import z from "zod";
import { ageSchema, emailSchema, nameSchema, passwordSchema } from "../auth/auth.schemas.js";

// The shape of "a user as the client may describe them": NO role (see the warning in auth.schemas.ts).
// Names reuse nameSchema so the 100-character limit exists in exactly one place.
export const userInputSchema = z.object({
  firstName: nameSchema,
  lastName: nameSchema,
  age: ageSchema,
  email: emailSchema,
  password: passwordSchema,
});

export type UserInput = z.infer<typeof userInputSchema>;

// Mirrors the DB check users_role_check. A type, not a zod schema, because no client ever sends it.
export type UserRole = "customer" | "admin";

// What the repository receives: the validated client input, with the password already HASHED, plus the role the SERVER chose.
// `role` is added HERE (not in userInputSchema) so a client can never supply it, while the repository still gets a required,
// correctly typed value.
// IF `role` WERE OPTIONAL OR MISSING: the repository could insert without a role and silently rely on the DB default.
export type UserInputHashed = Omit<UserInput, "password"> & { passwordHash: string; role: UserRole };

export type UserRow = {
  id: number;
  first_name: string;
  last_name: string;
  email: string;
  age: number;
  role: UserRole;
};

export type User = {
  id: number;
  firstName: string;
  lastName: string;
  email: string;
  age: number;
  role: UserRole;
};

// The row exactly as Postgres returns it when we ALSO ask for the password hash. Only the login lookup uses this.
// WHY a separate type and not an optional `password_hashed?` on UserRow: with an optional field, EVERY query result
//      "might" have a hash, and nothing tells you which ones really do.
// IF IT DID NOT EXIST: you'd either add the hash to UserRow (every lookup then claims to carry it) or use `any`.
export type UserRowWithHash = UserRow & { password_hashed: string };

// A User plus the password hash. Only the login flow should ever hold one of these.
// WHY a different type from User: if a function accepts `User`, you can't pass it a hash-carrying object by mistake
//      without TypeScript noticing, and a function returning `User` can never leak the hash.
// IF IT DID NOT EXIST: there'd be no type-level wall between "safe to send to the client" and "never send this".
export type UserWithHash = User & { passwordHash: string };
