import z from "zod";
import { emailSchema, passwordSchema } from "../auth/auth.schemas.js";

export const userInputSchema = z.object({
  firstName: z.string().trim().min(1, { error: "First name is required" }),
  lastName: z.string().trim().min(1, { error: "Last name is required" }),
  age: z.number().int().positive(),
  email: emailSchema,
  password: passwordSchema,
});

export type UserInput = z.infer<typeof userInputSchema>;

export type UserInputHashed = Omit<UserInput, "password"> & { passwordHash: string };

export type UserRow = {
  id: string;
  first_Name: string;
  last_Name: string;
  email: string;
  age: number;
};

export type User = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  age: number;
};
