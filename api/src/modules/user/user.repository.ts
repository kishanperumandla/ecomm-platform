import { pool } from "../../db.js";
import { mapPgError } from "../../utils/pgErrors.js";
import type { User, UserInputHashed, UserRow } from "./user.schemas.js";

export async function create(userInput: UserInputHashed) {
  const { firstName, lastName, email, age, role, passwordHash } = userInput;

  const queryText = `
    INSERT INTO users(first_name, last_name,  email, age, role, password_hashed )
    VALUES($1, $2, $3, $4, $5, $6)
    RETURNING id, first_name, last_name, email, age, role
  `;
  const values = [firstName, lastName, email, age, role, passwordHash];

  // PHASE 1 (step 1.5): translate DATABASE errors into APPLICATION errors HERE, in the repository.
  // WHY HERE: only this layer knows what SQLSTATE "23505" and the constraint name "users_email_key" mean.
  //      The service then deals purely with business meaning ("email duplicate"), not Postgres internals.
  // IF NOT TRANSLATED HERE: pg details
  // leak upward into business logic and the HTTP layer.
  let result;
  try {
    result = await pool.query<UserRow>(queryText, values);
  } catch (err) {
    // mapPgError (utils/pgErrors.ts) holds the rules for errors where Postgres ANSWERED: the constraint-name table
    // (users_email_key -> EMAIL_DUPLICATE with details [{ field: "email" }]), foreign keys, bad values.
    // "Database unreachable" is NOT handled here: it is not tied to this operation, so the global handler turns it into
    // a 503 (utils/transportErrors.ts) when this repository rethrows it unchanged.
    // The constraint-name check we used to do inline lives in that table, so a new UNIQUE constraint is never
    // mistaken for "email taken".
    // `{ operation: "create" }` tells it we were inserting, which matters for foreign-key errors.
    // `?? err`: when mapPgError returns undefined ("not mine", or a bug like a NOT NULL violation) we rethrow the
    //      ORIGINAL error unchanged and the global handler answers with a generic 500 and logs the real cause.
    // IF WE JUST `throw err`: duplicate emails and bad values would all become a generic 500.
    // IF WE SWALLOWED IT OR ALWAYS THREW A FIXED AppError: real bugs and outages would look like "email already exists".
    throw mapPgError(err, { operation: "create" }) ?? err;
  }
  const row = result.rows[0];
  if (!row) throw new Error("INSERT INTO users returned no row");

  const user = toUser(row);

  return user;
}

function toUser(row: UserRow): User {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    age: row.age,
    role: row.role,
  };
}
