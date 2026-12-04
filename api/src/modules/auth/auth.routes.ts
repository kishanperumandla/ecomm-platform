import { Router } from "express";

import { authLimiter, loginLimiter } from "../../middlewares/rate-limit/rateLimiters.js";
import { validate } from "../../middlewares/validate/validate.js";
import { requireAuth } from "../../middlewares/auth/auth.middleware.js";
import { loginInputSchema, registerInputSchema } from "./auth.schemas.js";

import { loginHandler, logoutHandler, meHandler, registerUserHandler } from "./auth.controllers.js";

export const authRoute = Router();

authRoute.post("/register", authLimiter, validate({ body: registerInputSchema }), registerUserHandler);

// loginLimiter: 10 FAILED attempts per 15 minutes per IP, counted separately from register.
// This is what makes password guessing impractical. IF LOGIN HAD NO LIMITER: thousands of guesses per minute.
// validate: runs the login schema BEFORE the controller. IF MISSING: the controller would get unchecked input.
authRoute.post("/login", loginLimiter, validate({ body: loginInputSchema }), loginHandler);

// requireAuth first: no valid cookie means the request stops with a 401 and `me` never runs.
// IF requireAuth WERE MISSING: getAuthUser would find no user and answer a 500 instead of a proper 401.
authRoute.get("/me", requireAuth, meHandler);

// Deliberately NO requireAuth on logout. A user whose token already expired must still be able to clear the cookie.
// It's POST, not GET, so a link or an image tag on another site can't log someone out (and browsers don't prefetch POSTs).
// IF IT REQUIRED AUTH: an expired-token user would get a 401 and the dead cookie would stay in their browser.
authRoute.post("/logout", logoutHandler);
