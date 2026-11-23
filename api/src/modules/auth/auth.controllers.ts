import type { Request, Response } from "express";
import * as authServices from "./auth.service.js";
import { registerInputSchema, type RegisterInputBody } from "./auth.schemas.js";

export async function registerUser(req: Request, res: Response) {
  req.log.error("❌:: Error Log:  Test Message");
  const data = res.locals.validated.body as RegisterInputBody;
  const user = await authServices.register(data);

  res.status(201).json({
    message: "user created successfully",
    user,
  });
}
