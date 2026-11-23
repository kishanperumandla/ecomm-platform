import { rateLimit } from "express-rate-limit";
import { AppError } from "../app-errors/app.errors.js";

// One factory so every limiter shares the same settings and, above all, the same error shape.
function createLimiter(opts: { windowMs: number; limit: number; message: string }) {
  return rateLimit({
    windowMs: opts.windowMs,
    limit: opts.limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, _res, next) => {
      next(AppError.tooManyRequests("RATE_LIMITED", opts.message));
    },
  });
}

export const generalLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  message: "Too many requests. Please try again later.",
});

export const authLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  message: "Too many attempts. Please try again in 15 minutes.",
});
