import type { RequestHandler, Response } from "express";
import { AppError } from "../app-errors/app.errors.js";
import { AUTH_COOKIE_NAME } from "../../modules/auth/cookie.js";
import { verifyToken } from "../../modules/auth/token.js";
import * as userRepository from "../../modules/user/user.repository.js";
import type { User, UserRole } from "../../modules/user/user.schemas.js";

// `RequestHandler` types (req, res, next) for us, so we don't repeat Express' types by hand.
// `async` is fine in Express 5: if it throws or a promise rejects, Express forwards it to globalErrorHandler.
// IF THIS WERE EXPRESS 4: you'd need try/catch + next(err) in every async middleware, or errors would hang the request.
export const requireAuth: RequestHandler = async (req, res, next) => {
  // cookie-parser (mounted in app.ts) fills req.cookies. The `?.` is a safety net: if someone removes cookieParser from
  // app.ts, this answers a clean 401 instead of crashing with "Cannot read properties of undefined".
  const token: unknown = req.cookies?.[AUTH_COOKIE_NAME];

  // No cookie, or something that isn't a string (cookie-parser can turn a value starting with "j:" into an object).
  // IF THIS CHECK WERE MISSING: verifyToken would receive a non-string and fail in a confusing way.
  // `NOT_AUTHENTICATED` (not INVALID_TOKEN) because there is simply nothing to check: the frontend should show "please log in".
  if (typeof token !== "string" || token.length === 0) {
    throw AppError.unAuthorised("NOT_AUTHENTICATED", "Authentication required");
  }

  // Checks signature + expiry. Throws a 401 INVALID_TOKEN itself, so no try/catch is needed here.
  // IF WE SKIPPED THIS AND ONLY LOOKED FOR "a cookie exists": anyone could send access_token=banana and get in.
  const { userId } = verifyToken(token);

  // Load the CURRENT user. Two reasons:
  //  (a) a valid token can belong to a user who was deleted since; without this lookup they'd keep access until expiry.
  //  (b) we get the up-to-date role, instead of trusting the one frozen inside the token.
  // `findById` selects no password hash, so this object is safe to hand to controllers.
  const user = await userRepository.findById(userId);

  // Same message and code as a bad token: to the client, "your login is no longer valid" is all that matters.
  // IF IT FELL THROUGH WITH user === undefined: a controller would act for a ghost user.
  if (!user) {
    throw AppError.unAuthorised("INVALID_TOKEN", "Invalid or expired token");
  }

  // Hand the user to whoever runs next. IF NOT SET: controllers would have no idea who is calling.
  res.locals.user = user;

  // IF next() WERE MISSING: the request hangs forever; the controller never runs and the client waits until timeout.
  next();
};

// Reads the logged-in user back out of res.locals with a proper type.
// WHY a helper: res.locals is `any`-shaped, so `res.locals.usre.role` would compile even with a typo.
// It also throws if requireAuth was forgotten on the route. That is a PROGRAMMING mistake, so it's a 500
// (AppError.internal), not a 401: it's our bug, not the client's.
// IF IT DID NOT EXIST: every controller would repeat the cast, and a route missing requireAuth would crash with a vague
//      "Cannot read properties of undefined".
export function getAuthUser(res: Response): User {
  const user = res.locals.user as User | undefined;
  if (!user) {
    throw AppError.internal("INTERNAL_SERVER_ERROR", "Something went wrong", {
      logContext: { reason: "getAuthUser called on a route without requireAuth" },
    });
  }
  return user;
}

// A FACTORY: requireRole("admin") RETURNS the middleware. Express middleware can only take (req, res, next), so the allowed
// roles have to be captured from outside. `...allowed` lets you write requireRole("admin") or requireRole("admin", "customer").
// IF IT WERE A PLAIN MIDDLEWARE: the role would be hard-coded inside, so you'd write one copy per role.
export function requireRole(...allowed: UserRole[]): RequestHandler {
  return (_req, res, next) => {
    // Reuses getAuthUser, so forgetting requireAuth BEFORE this one fails loudly (500) instead of letting anyone through.
    // IF IT FELL THROUGH ON A MISSING USER: a missing requireAuth would silently skip the check = an open admin endpoint.
    const user = getAuthUser(res);

    // 403, not 401: we know who they are; they just aren't allowed.
    // The message doesn't list the required roles. IF IT DID ("requires admin"): you'd hand attackers a map of your system.
    if (!allowed.includes(user.role)) {
      throw AppError.forbidden("FORBIDDEN", "You do not have permission to do this");
    }

    // IF next() WERE MISSING: allowed users would hang forever.
    next();
  };
}
