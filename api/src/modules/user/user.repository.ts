import { query } from "../../db.js";
import type { User, UserInputHashed, UserRow, UserRowWithHash, UserWithHash } from "./user.schemas.js";

export async function createUser(userInput: UserInputHashed) {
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

// Looks a user up by email for LOGIN. This is the ONLY function that returns the password hash.
// Returns `undefined` when nobody has that email. It does NOT throw "not found": this layer doesn't know what "no such
// user" means to the caller (login must hide it, other code may not), so the service decides.
// IF IT THREW HERE: login could not give "wrong email" and "wrong password" the same answer, which would let an attacker
//      discover which emails have accounts.
export async function findUserByEmail(email: string): Promise<UserWithHash | undefined> {
  // The columns are listed by name, never `SELECT *`. `$1` is a placeholder: the email travels separately from the SQL,
  // so a malicious email can never be run as SQL (SQL injection).
  // IF YOU BUILT THE SQL BY JOINING THE EMAIL INTO THE STRING: someone could register with an email that rewrites your query.
  const queryText = `
    SELECT id, first_name, last_name, email, age, role, password_hashed
    FROM users
    WHERE email = $1
  `;

  // `{ operation: "read" }` tells query() what we are doing. IF OMITTED: it still works, but the error mapper loses the context.
  const result = await query<UserRowWithHash>(queryText, [email], { operation: "read" });

  // With `noUncheckedIndexedAccess` on, rows[0] is `UserRowWithHash | undefined`. No rows -> no such user.
  // IF YOU SKIPPED THIS CHECK: TypeScript refuses to compile (it knows rows[0] might not exist).
  const row = result.rows[0];
  if (!row) return undefined;

  return toUserWithHash(row);
}

// Looks a user up by id for everything that is NOT login ("who is logged in?", admin pages).
// It returns `User`, which has NO password hash, and the SQL below doesn't even select it.
// IF THIS SELECTED password_hashed TOO: one careless `res.json(user)` would send the hash to the browser.
export async function findUserById(id: number): Promise<User | undefined> {
  // Explicit column list WITHOUT password_hashed. `SELECT *` would pull the hash in.
  // The same protection exists twice on purpose: the SQL doesn't fetch it, and the return type has no field for it.
  const queryText = `
    SELECT id, first_name, last_name, email, age, role
    FROM users
    WHERE id = $1
  `;

  const result = await query<UserRow>(queryText, [id], { operation: "read" });

  const row = result.rows[0];
  return row ? toUser(row) : undefined;
}

// Turns the database row (snake_case, includes the hash) into the app's camelCase shape.
// WHY it builds on toUser: the six public fields are converted in one place; this only ADDS the hash.
// IF YOU COPIED THE FIELD LIST HERE: the two mappers would drift apart the next time you add a column.
function toUserWithHash(row: UserRowWithHash): UserWithHash {
  return { ...toUser(row), passwordHash: row.password_hashed };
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
