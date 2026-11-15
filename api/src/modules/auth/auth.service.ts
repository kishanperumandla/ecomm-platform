import { hash } from "bcrypt";
import { isPgError } from "../../utils/errors.js";
import * as userRepository from "../user/user.repository.js";
import type { RegisterInputBody, RegisterInput } from "./auth.schemas.js";
import { AppError } from "../../middlewares/app-errors/app.errors.js";
AppError;

export async function register(registerInputbody: RegisterInputBody) {
  try {
    const { firstName, lastName, email, age, password } = registerInputbody;
    const passwordHash = await hash(password, 12);

    const user = await userRepository.create({ firstName, lastName, email, age, passwordHash });
    return user;
  } catch (err) {
    if (isPgError(err, "23505")) {
      console.log("PRERROr:\n", err);

      throw AppError.conflict("EMAIL_DUPLICATE", "an Account already exists with this email");
    }

    throw err;
  }
}
