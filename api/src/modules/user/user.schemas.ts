import z from "zod";
import { ageSchema, emailSchema, passwordSchema } from "../auth/auth.schemas.js";

export const userInputSchema = z.object({
  firstName: z.string().trim().min(1, { error: "First name is required" }),
  lastName: z.string().trim().min(1, { error: "Last name is required" }),
  age: ageSchema,
  role: z.enum(["customer", "admin"]),
  email: emailSchema,
  password: passwordSchema,
});

export type UserInput = z.infer<typeof userInputSchema>;

export type UserInputHashed = Omit<UserInput, "password"> & { passwordHash: string };

export type UserRole = "customer" | "admin";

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
