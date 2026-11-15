import { pool } from "../../db.js";
import { AppError } from "../../middlewares/app-errors/app.errors.js";
import type { User, UserInputHashed, UserRow } from "./user.schemas.js";

export async function create(userInput: UserInputHashed) {
  const { firstName, lastName, email, age, passwordHash } = userInput;

  const quryText = `
    INSERT INTO users(first_name, last_name,  email, age, password_hashed )
    VALUES($1, $2, $3, $4, $5)
    RETURNING id, first_name, last_name, email, age
  `;
  const values = [firstName, lastName, email, age, passwordHash];

  const result = await pool.query<UserRow>(quryText, values);
  const row = result.rows[0];
  if (!row) throw new Error("INSERT INTO users returned no row");

  const user = toUser(row);

  return user;
}

function toUser(row: UserRow): User {
  return { id: row.id, firstName: row.first_Name, lastName: row.last_Name, email: row.email, age: row.age };
}
