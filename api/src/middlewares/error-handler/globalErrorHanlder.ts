import { ZodError } from "zod";
import { AppError } from "../app-errors/app.errors.js";
import type { NextFunction, Request, Response } from "express";
import type { ErrorRequestHandler } from "express";

export function globalErrorHanlder(err: unknown, _req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) {
    next(err);
    return;
  }
  // Zod Errors
  if (err instanceof ZodError) {
    res.status(400).json({
      code: "BAD_REQUEST",
      message: "Invalid Request",
      details: err.issues.map((issue) => ({
        field: issue.path.join("."),
        message: issue.message,
      })),
    });
    return;
  }

  // App Errors
  if (err instanceof AppError) {
    res.status(err.status).json({
      code: err.code,
      message: err.message,
      details: err.details,
    });
    return;
  }

  //DB erros
  console.log("🅱️ BC ERROR LOGS:\n", err);
  res.status(500).json({
    code: "INTERNAL_SERVER_ERROR",
    message: "Something went wrong",
  });
}
