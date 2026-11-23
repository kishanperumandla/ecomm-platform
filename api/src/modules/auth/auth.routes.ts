import { Router } from "express";

import { authLimiter } from "../../middlewares/rate-limit/rateLimiters.js";
import { validate } from "../../middlewares/validate/validate.js";
import { registerInputSchema } from "./auth.schemas.js";

import * as authController from "./auth.controllers.js";

export const authRoute = Router();

authRoute.post("/register", authLimiter, validate({ body: registerInputSchema }), authController.registerUser);
