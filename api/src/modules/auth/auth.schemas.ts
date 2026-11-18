import z from "zod";

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: "Invalid email address" }));
export const passwordSchema = z.string().min(3, { error: "Password must be at least 3 characters" });

export const registerInputSchema = z
  .object({
    firstName: z.string().trim().min(1, { error: "First name is required" }),
    lastName: z.string().trim().min(1, { error: "Last name is required" }),
    email: emailSchema,
    age: z.number().int().positive(),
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
