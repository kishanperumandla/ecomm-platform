import { query } from "../../db.js";
import type { User, UserInputHashed, UserRow } from "./user.schemas.js";

export async function create(userInput: UserInputHashed) {
  const { firstName, lastName, email, age, role, passwordHash } = userInput;

  const queryText = `
    INSERT INTO users(first_name, last_name,  email, age, role, password_hashed )
    VALUES($1, $2, $3, $4, $5, $6)
    RETURNING id, first_name, last_name, email, age, role
  `;
  const values = [firstName, lastName, email, age, role, passwordHash];

  // No try/catch here on purpose: query() (db.ts) translates database errors into AppError (users_email_key ->
  // EMAIL_DUPLICATE with details [{ field: "email" }], outages -> 503, bugs stay raw and become a logged 500).
  // The only thing THIS layer knows, and so the only thing it passes, is WHAT it was doing: { operation: "create" }.
  // IF THE operation WERE OMITTED: foreign-key errors could not be told apart (bad reference on insert vs blocked delete).
  // IF WE CALLED pool.query DIRECTLY: no translation would happen, and a duplicate email would become a generic 500.
  const result = await query<UserRow>(queryText, values, { operation: "create" });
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
