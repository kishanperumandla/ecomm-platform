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
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  UNPROCESSABLE_ENTITY: 422,
  TOO_MANY_REQUESTS: 429,
  INTERNAL_SERVER_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
  BAD_GATEWAY: 502,
  GATEWAY_TIMEOUT: 504,
};
