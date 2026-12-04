import type { Request, Response } from "express";
import { loginUser, registerUser } from "./auth.service.js";
import type { LoginInput, RegisterInputBody } from "./auth.schemas.js";
import { signToken } from "./token.js";
import { setAuthCookie, clearAuthCookie } from "./cookie.js";
import { getAuthUser } from "../../middlewares/auth/auth.middleware.js";

export async function registerUserHandler(_req: Request, res: Response) {
  const data = res.locals.validated.body as RegisterInputBody;
  const user = await registerUser(data);

  res.status(201).json({
    message: "user created successfully",
    user,
  });
}

export async function loginHandler(_req: Request, res: Response) {
  // `validate` already checked and cleaned the body (email trimmed and lowercased). This is that clean copy.
  // IF YOU READ req.body INSTEAD: you'd skip validation and the lowercase step, so "Ana@X.com" would never be found.
  const input = res.locals.validated.body as LoginInput;

  // The service checks the password and throws the generic 401 on failure. We don't catch it: the global handler answers.
  const user = await loginUser(input);

  // Making the token and setting the cookie are HTTP concerns, so they live here and not in the service.
  // IF THE SERVICE DID IT: it would need `res`, and you couldn't test the login logic without a fake response.
  setAuthCookie(res, signToken(user));

  // The token is NOT in the body. The browser keeps it in the httpOnly cookie, out of reach of JavaScript.
  // IF IT WERE IN THE BODY TOO: the frontend would be tempted to store it in localStorage and undo the whole point of the cookie.
  res.status(200).json({ message: "logged in successfully", user });
}

export function meHandler(_req: Request, res: Response) {
  // requireAuth already loaded the current user (no hash). getAuthUser gives it back with a proper type.
  // IF IT RETURNED THE TOKEN'S CONTENTS INSTEAD: a demoted user would still see their old role here.
  res.status(200).json({ user: getAuthUser(res) });
}

export function logoutHandler(_req: Request, res: Response) {
  clearAuthCookie(res);
  // 204 = success with no body. IF YOU SENT 200 + JSON: it works, but there's nothing to say.
  res.status(204).send();
}
