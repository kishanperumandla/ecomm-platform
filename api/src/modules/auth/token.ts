// `jsonwebtoken` is a CommonJS package, so in this ESM project we use its default export (jwt.sign / jwt.verify).
// IF NAMED IMPORTS WERE USED: they sometimes fail at startup depending on Node's CommonJS detection.
import jwt from "jsonwebtoken";
// `import type`: SignOptions is only a type, and `verbatimModuleSyntax` requires the `type` keyword for those.
import type { SignOptions } from "jsonwebtoken";
// Validated config (JWT_SECRET >= 32 chars, JWT_EXPIRES_IN like "15m").
// IF THE SECRET WERE HARD-CODED (e.g. 'my-secret'): it would be committed to git, and anyone could forge an admin token.
import { env } from "../../config/envSchema.js";
// IF `throw new Error` WERE USED: a bad token would answer 500 instead of a clean 401 JSON error.
import { AppError } from "../../middlewares/app-errors/app.errors.js";
import type { UserRole } from "../user/user.schemas.js";

// What we put inside the token: id and role only. A JWT is SIGNED, not encrypted: anyone holding it can read it.
// IF EMAIL/NAME WERE ADDED: personal data would sit readable in the browser and in any log that captures the cookie.
export type AuthTokenPayload = {
  userId: number;
  role: UserRole;
};

// One place for the algorithm, used when signing AND verifying.
// IF verify() DID NOT PIN IT: a token could choose its own algorithm (the "alg: none" attack, i.e. no signature at all).
const ALGORITHM = "HS256";

// Creates a token for a user who just logged in. Takes only { id, role } so a hash-carrying user can't be passed in by accident.
export function signToken(user: { id: number; role: UserRole }): string {
  return jwt.sign(
    // Custom claim: lets "is this an admin?" checks skip a database call. IF MISSING: requireRole (4.5) has nothing to check.
    { role: user.role },
    env.JWT_SECRET,
    {
      algorithm: ALGORITHM,
      // `sub` (subject) is the standard claim for "who this token is about"; it must be a string, hence String().
      // NOTE: `{ user.id, ... }` as in a draft is not valid JS: an object needs `key: value`.
      subject: String(user.id),
      // Lifetime, e.g. "15m" ("15min" is NOT valid: the unit is `m`). The library adds the `exp` claim.
      // IF OMITTED: tokens never expire, so a stolen one works forever.
      // The cast: the library's type accepts only specific string shapes; env gives a plain string, and envSchema's regex
      // already guarantees the right format. NonNullable<...> because `exactOptionalPropertyTypes` forbids passing a type
      // that includes `undefined` to an optional property.
      expiresIn: env.JWT_EXPIRES_IN as NonNullable<SignOptions["expiresIn"]>,
    },
  );
}

// Checks a token string and returns who it belongs to, or throws a 401.
// It takes the TOKEN as an argument; it does NOT read the cookie. Reading req.cookies is the job of the requireAuth
// middleware (4.5). IF THIS FUNCTION TOUCHED `req`: it could not be tested without a fake request, and it couldn't be reused
// (e.g. for a token sent in an Authorization header).
export function verifyToken(token: string): AuthTokenPayload {
  let decoded: string | jwt.JwtPayload;

  try {
    // Checks the signature AND the expiry, and throws if anything is wrong (tampered, expired, malformed, wrong secret).
    // IF jwt.decode() WERE USED INSTEAD: it reads the token WITHOUT checking the signature, so forged tokens would pass.
    decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: [ALGORITHM] });
  } catch {
    // One generic message for every failure: "expired" vs "bad signature" only helps an attacker probe; the client does
    // the same thing either way (log in again). IF THE RAW LIBRARY ERROR ESCAPED: the handler would answer 500.
    throw AppError.unAuthorised("INVALID_TOKEN", "Invalid or expired token");
  }

  // verify() may return a plain string when the token body isn't an object. We only issue objects, so that's not our token.
  // IF SKIPPED: TypeScript won't let you read `.sub`, and a odd token could crash at runtime.
  if (typeof decoded === "string") {
    throw AppError.unAuthorised("INVALID_TOKEN", "Invalid or expired token");
  }

  // `sub` is a string like "5"; the database id is a number (findUserById takes a number), so convert it.
  // IF PASSED ON AS A STRING: `===` comparisons with a user id would silently be false.
  const userId = Number(decoded.sub);
  const role = decoded["role"];

  // A valid signature doesn't guarantee sensible contents (old app version, a bug that signed something odd).
  // IF SKIPPED: NaN or an unknown role string could flow into the database query and the admin check.
  if (!Number.isInteger(userId) || userId <= 0 || (role !== "customer" && role !== "admin")) {
    throw AppError.unAuthorised("INVALID_TOKEN", "Invalid or expired token");
  }

  return { userId, role };
}
