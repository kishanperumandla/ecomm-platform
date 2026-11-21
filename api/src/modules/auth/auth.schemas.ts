import z from "zod";

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: "Invalid email address" }));

export const ageSchema = z
  .number({ error: "Age must be a number" })
  .int({ error: "Age must be a whole number" })
  .min(1, { error: "Age must be at least 1" })
  .max(149, { error: "Age must be 149 or less" });

// 8 is a deliberate floor (OWASP minimum); 72 is bcrypt's hard limit.
export const passwordSchema = z
  .string({ error: "Password is required" })
  .min(8, { error: "Password must be at least 8 characters" })
  .max(72, { error: "Password must be 72 characters or less" });

export const registerInputSchema = z
  .object({
    firstName: z.string().trim().min(1, { error: "First name is required" }),
    lastName: z.string().trim().min(1, { error: "Last name is required" }),
    email: emailSchema,
    age: ageSchema,
    role: z.enum(["customer", "admin"]),
    password: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((val) => val.password === val.confirmPassword, {
    error: "Passwords do not match",
    path: ["confirmPassword"],
  });

export type RegisterInputBody = z.infer<typeof registerInputSchema>;
export type RegisterInput = Omit<z.infer<typeof registerInputSchema>, "confirmPassword">;
