import { pool } from "../../db.js";
import { AppError } from "../../middlewares/app-errors/app.errors.js";
import { isPgError } from "../../utils/errors.js";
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
  // IF NOT TRANSLATED HERE: pg details leak upward into business logic and the HTTP layer.
  let result;
  try {
    result = await pool.query<UserRow>(queryText, values);
  } catch (err) {
    // 23505 = unique_violation. We ALSO check the constraint name, because 23505 alone only says
    // "some unique constraint failed". If you later add `phone UNIQUE`, a duplicate phone would also be 23505 and
    // users would wrongly be told their EMAIL is taken.
    if (isPgError(err, "23505") && err.constraint === "users_email_key") {
      throw AppError.conflict("EMAIL_DUPLICATE", "An account already exists with this email", {
        // Client-safe: tells the frontend WHICH field to highlight. Contains no value, table or constraint name.
        details: [{ field: "email" }],
        // The original pg error: kept for developers (the handler logs it), never sent to the client.
        // IF OMITTED: the constraint/table/stack are lost and you can't debug production failures.
        cause: err,
      });
    }
    // Anything else (connection refused, syntax error, timeout...) is NOT something we can explain to the user.
    // Rethrow unchanged: the global handler will turn it into a generic 500 and log the real error.
    // IF SWALLOWED OR MISLABELED: real outages would look like "email already exists".
    throw err;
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
