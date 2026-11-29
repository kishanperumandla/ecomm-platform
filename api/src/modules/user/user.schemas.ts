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
