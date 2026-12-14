# API error codes

Every error response has this shape: `{ code, message, details?, requestId }`.

- The frontend branches on **`code`**, never on `message` (message is human text and may change).
- `details` is only present when it helps the client. For field problems it is `[{ field, message? }]`.
- `requestId` is the value of the `X-Request-Id` header. Quote it to find the exact log lines.
- When you add a new `code` anywhere in the API, add a row here in the same commit.

## Codes that exist today

| code                      | HTTP      | Meaning                                                                                                                                 | `details`                                              | Produced by                                             |
| ------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------- |
| `BAD_REQUEST`             | 400       | Request failed validation (zod) or was rejected by the body parser.                                                                     | `[{ field, message }]` for validation failures         | globalErrorHandler (`ZodError`, body-parser fallback)   |
| `INVALID_JSON`            | 400       | The request body is not valid JSON.                                                                                                     | none                                                   | globalErrorHandler (body parser)                        |
| `PAYLOAD_TOO_LARGE`       | 413       | The body is larger than the 100 kB limit.                                                                                               | none                                                   | globalErrorHandler (body parser)                        |
| `ROUTE_NOT_FOUND`         | 404       | No route matches the method and path.                                                                                                   | none                                                   | `app.ts` catch-all                                      |
| `EMAIL_DUPLICATE`         | 409       | An account already exists with this email.                                                                                              | `[{ field: "email" }]`                                 | pgErrors.ts (`users_email_key`)                         |
| `EMAIL_INVALID`           | 400       | The email is not lowercase (database safety net; zod lowercases it first).                                                              | `[{ field: "email" }]`                                 | pgErrors.ts (`users_email_lowercase_check`)             |
| `INVALID_INPUT`           | 400       | A value is not acceptable to the database (too long, out of range, wrong type, bad date). Safety net behind zod.                        | `[{ field: "age" }]` for the age check, otherwise none | pgErrors.ts (`users_age_check`, class `22`)             |
| `INSUFFICIENT_STOCK`      | 422       | Not enough stock to fulfil the order. The message names the product, the stock left and the quantity requested.                         | `[{ field: "productId", message }]` from the service, otherwise none | order.services.ts, pgErrors.ts (`products_stock_quantity_check`, safety net) |
| `PRODUCT_NOT_AVAILABLE`   | 422       | A product in the order does not exist or is hidden (`is_available = false`). Both cases look the same, so hidden products cannot be discovered. | `[{ field: "productId", message }]`                    | order.services.ts                                       |
| `ORDER_NOT_FOUND`         | 404       | No order with this id belongs to the logged-in user. Another user's order looks the same as a missing one.                              | none                                                   | order.services.ts                                       |
| `ORDER_INVALID_STATE`     | 422       | The order's current status does not allow this action (only `pending` orders can be cancelled). The message names the current status. | none                                                   | order.services.ts                                       |
| `IDEMPOTENCY_KEY_REUSED`  | 422       | The `Idempotency-Key` was already used by this user for a different order (other products or quantities). Use a new key. | none                                                   | order.services.ts                                       |
| `IDEMPOTENCY_KEY_IN_USE`  | 409       | Two requests with the same `Idempotency-Key` ran at the same moment; the second was rolled back. Retry shortly and the first request's order is returned. | none                                                   | pgErrors.ts (`orders_user_id_idempotency_key_key`)      |
| `REFERENCE_NOT_FOUND`     | 422       | A referenced row does not exist (e.g. an order for a missing product).                                                                  | none                                                   | pgErrors.ts (`23503` on create/update)                  |
| `RESOURCE_IN_USE`         | 409       | The item is still referenced by other rows and cannot be deleted.                                                                       | none                                                   | pgErrors.ts (`23503` on delete)                         |
| `CONSTRAINT_VIOLATION`    | 409 / 422 | A database rule (unique = 409, check = 422) was broken and no specific code exists for it.                                              | none                                                   | pgErrors.ts (fallback for `23505`, `23514`, class `23`) |
| `INVALID_CREDENTIALS`     | 401       | Wrong email or password (the same answer for both, so emails can't be discovered).                                                      | none                                                   | auth.service.ts (`loginUser`)                           |
| `NOT_AUTHENTICATED`       | 401       | No auth cookie was sent. The frontend should send the user to the login page.                                                           | none                                                   | auth.middleware.ts (`requireAuth`)                      |
| `INVALID_TOKEN`           | 401       | The cookie's token is expired, tampered with, malformed, or belongs to a deleted user.                                                  | none                                                   | token.ts (`verifyToken`), auth.middleware.ts            |
| `FORBIDDEN`               | 403       | Logged in, but the role is not allowed to do this.                                                                                      | none                                                   | auth.middleware.ts (`requireRole`)                      |
| `PRODUCT_NOT_FOUND`       | 404       | No available product has this id (soft-deleted products look the same as missing ones).                                                 | none                                                   | product.service.ts                                      |
| `IMAGE_LIMIT_REACHED`     | 409       | The product already has the maximum of 8 confirmed images.                                                                              | none                                                   | image.service.ts                                        |
| `PRODUCT_IMAGE_NOT_FOUND` | 404       | No image with this id exists for this product.                                                                                          | none                                                   | image.service.ts                                        |
| `IMAGE_NOT_UPLOADED`      | 422       | The confirm request arrived but no file exists in S3 under the image's key.                                                             | none                                                   | image.service.ts                                        |
| `IMAGE_INVALID`           | 422       | The uploaded file's first bytes are not a JPEG, PNG or WebP image, or do not match the declared type. The file and the row are deleted. | none                                                   | image.service.ts                                        |
| `RATE_LIMITED`            | 429       | Too many requests from this IP in the time window.                                                                                      | none                                                   | `rateLimiters.ts`                                       |
| `SERVICE_UNAVAILABLE`     | 503       | The database is unreachable or unavailable (outage, pool timeout, deadlock). Safe to retry.                                             | none                                                   | transportErrors.ts                                      |
| `INTERNAL_SERVER_ERROR`   | 500       | Unexpected failure. The message is deliberately vague; the real cause is only in the logs.                                              | none                                                   | db.ts fallback, globalErrorHandler fallback             |

## Planned (add a row when you implement it)

Nothing is planned right now. (`PRODUCT_IN_USE` is not needed: products are soft-deleted.)

## Notes

- `BAD_REQUEST` is used for zod validation and also as the body-parser fallback. The frontend tells them apart by
  `details`. A separate `VALIDATION_ERROR` code would be clearer, but it changes existing behaviour.
- `CONSTRAINT_VIOLATION` has two statuses: a unique violation (`23505`) is 409, a check violation (`23514`) is 422.
