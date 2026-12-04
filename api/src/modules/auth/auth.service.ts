import { compare, hash } from "bcrypt";
import { createUser, findUserByEmail } from "../user/user.repository.js";
import { AppError } from "../../middlewares/app-errors/app.errors.js";
import type { User } from "../user/user.schemas.js";
import type { LoginInput, RegisterInputBody } from "./auth.schemas.js";

const BCRYPT_ROUNDS = 12;

// A real bcrypt hash of a random string, computed ONCE when the app starts.
// Used only when the email doesn't exist, so we still do one bcrypt compare (see loginUser()).
// IF IT DID NOT EXIST: "unknown email" would answer in ~1 ms and "wrong password" in ~250 ms; an attacker could time
//      requests and learn which emails have accounts, even though both return the same message.
const DUMMY_HASH = await hash("not-a-real-password-just-for-timing", BCRYPT_ROUNDS);

// The service is PURE business logic: no try/catch (the repository and global handler deal with errors).
export async function registerUser(registerInputbody: RegisterInputBody) {
  // `role` is NOT read from the request: the public register schema has no such field.
  const { firstName, lastName, email, age, password } = registerInputbody;

  // 12 salt rounds: slow enough to make brute-forcing stolen hashes expensive.
  // IF STORED PLAIN: a database leak would expose every user's real password.
  const passwordHash = await hash(password, BCRYPT_ROUNDS);

  // The SERVER decides the role: everyone who registers publicly is a customer.
  // IF THE ROLE CAME FROM THE REQUEST: anyone could register as an admin by sending {"role": "admin"}.
  return createUser({ firstName, lastName, email, age, role: "customer", passwordHash });
}

// Checks an email + password. Returns the user WITHOUT the hash, or throws the same 401 for every kind of failure.
export async function loginUser({ email, password }: LoginInput): Promise<User> {
  const found = await findUserByEmail(email);

  // Always run exactly one bcrypt compare, against the real hash or the dummy one.
  // IF WE RETURNED EARLY WHEN THE EMAIL IS MISSING: response time would reveal which emails are registered.
  const passwordOk = await compare(password, found ? found.passwordHash : DUMMY_HASH);

  // ONE generic error for "no such email" and "wrong password", with the same message and code.
  // IF THEY DIFFERED ("email not found" vs "wrong password"): attackers could enumerate registered emails.
  if (!found || !passwordOk) {
    throw AppError.unAuthorised("INVALID_CREDENTIALS", "Invalid email or password");
  }

  // Strip the hash before the user leaves the service. IF WE RETURNED `found`: one res.json(user) would leak the hash.
  const { passwordHash: _passwordHash, ...user } = found;
  return user;
}
