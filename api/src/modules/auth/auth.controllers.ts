import type { Request, Response } from "express";
import * as authServices from "./auth.service.js";
import { registerInputSchema, type RegisterInputBody } from "./auth.schemas.js";

export async function registerUser(req: Request<RegisterInputBody>, res: Response) {
  const data = registerInputSchema.parse(req.body);
  const user = await authServices.register(data);

  res.status(201).json({
    message: "user created successfully",
    user,
  });
}
