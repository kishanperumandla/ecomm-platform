import type { UserRow } from "./user.schemas.js";
// The row exactly as Postgres returns it when we ALSO ask for the password hash. Only the login lookup uses this.
// WHY a separate type and not an optional `password_hashed?` on UserRow: with an optional field, EVERY query result
//      "might" have a hash, and nothing tells you which ones really do.

// IF IT DID NOT EXIST: you'd either add the hash to UserRow (every lookup then claims to carry it) or use `any`.
export type UserRowWithHash = UserRow & { password_hashed: string };

// A User plus the password hash. Only the login flow should ever hold one of these.
// WHY a different type from User: if a function accepts `User`, you can't pass it a hash-carrying object by mistake
//      without TypeScript noticing, and a function returning `User` can never leak the hash.
// IF IT DID NOT EXIST: there'd be no type-level wall between "safe to send to the client" and "never send this".
export type UserWithHash = User & { passwordHash: string };
