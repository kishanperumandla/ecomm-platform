import { hash } from "bcrypt";
import * as userRepository from "../user/user.repository.js";
import type { RegisterInputBody } from "./auth.schemas.js";

// PHASE 1 (step 1.5): the service is now PURE business logic.
//
// REMOVED on purpose:
//  - the try/catch around the insert: the repository already turns "duplicate email" into an AppError, and any other
//    error should travel up untouched to the global handler. Express 5 forwards rejected promises automatically.
//  - console.log("PRERROr", err): logging happens in ONE place (the global error handler), once per error, with
//    secrets redacted. IF IT STAYED: every duplicate email would be logged twice and the raw pg error, containing the
//    user's email, would be printed.
//  - the stray `AppError;` statement: it did nothing and only kept an otherwise unused import alive.
export async function register(registerInputbody: RegisterInputBody) {
  // `role` is NOT read from the request any more: the public register schema has no such field.
  const { firstName, lastName, email, age, password } = registerInputbody;

  // 12 salt rounds: slow enough to make brute-forcing stolen hashes expensive.
  // IF STORED PLAIN: a database leak would expose every user's real password.
  const passwordHash = await hash(password, 12);

  // The SERVER decides the role: everyone who registers publicly is a customer.
  // IF THE ROLE CAME FROM THE REQUEST: anyone could register as an admin by sending {"role": "admin"}.
  return userRepository.create({ firstName, lastName, email, age, role: "customer", passwordHash });
}
