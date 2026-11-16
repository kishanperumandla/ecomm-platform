// PHASE 1 (step 1.3): the ONE place where "kind" becomes an HTTP status number.
//
// This file is part of the HTTP layer. Services and repositories must never import it.
//
// WHY `Record<ErrorKind, number>`: TypeScript forces an entry for EVERY kind. If you add a new kind to ErrorKind
//      and forget it here, the project stops compiling.
// IF THIS MAP DID NOT EXIST (status numbers written inside services/repositories): HTTP knowledge spreads
//      through the whole codebase and the same decision gets duplicated and drifts apart.

import type { ErrorKind } from "../app-errors/app.errors.js";

export const kindToHttpStatus: Record<ErrorKind, number> = {
  INVALID: 400,
  UNAUTHENTICATED: 401,
  NOT_FOUND: 404,
  CONFLICT: 409,
};
