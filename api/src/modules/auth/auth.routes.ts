import { Router } from "express";

import * as authController from "./auth.controllers.js";

export const authRoute = Router();

authRoute.post("/", authController.registerUser);
