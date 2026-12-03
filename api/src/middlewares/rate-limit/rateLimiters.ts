import { rateLimit } from "express-rate-limit";
import { AppError } from "../app-errors/app.errors.js";

// One factory so every limiter shares the same settings and, above all, the same error shape.
function createLimiter(opts: { windowMs: number; limit: number; message: string; onlyCountFailures?: boolean }) {
  return rateLimit({
    windowMs: opts.windowMs,
    limit: opts.limit,
    // When true, responses with status < 400 (successful requests) do NOT use up the allowance.
    // IF ALWAYS FALSE: a real user who logs in successfully a few times is locked out like an attacker.
    skipSuccessfulRequests: opts.onlyCountFailures ?? false,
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

// REGISTER: strict, because every request creates a row and costs a bcrypt hash.
export const authLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  message: "Too many attempts. Please try again in 15 minutes.",
});

// LOGIN: its own counter (so registering doesn't use up login attempts) that only counts FAILED attempts.
// 10 wrong guesses per 15 minutes per IP keeps password guessing impractical while a user with a typo or two is fine.
// IF LOGIN SHARED authLimiter: register + login + one typo = locked out for 15 minutes.
export const loginLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: "Too many login attempts. Please try again in 15 minutes.",
  onlyCountFailures: true,
});
