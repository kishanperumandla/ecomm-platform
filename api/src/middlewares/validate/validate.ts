import type { NextFunction, Request, Response } from "express";
import type { ZodType } from "zod";

// Which parts of the request this route wants checked. Every part is optional.
// `headers` is for routes that read a request header, such as Idempotency-Key. Node lowercases every header name in
// req.headers, so a headers schema must use lowercase names ("idempotency-key").
type ValidationSchemas = { body?: ZodType; params?: ZodType; query?: ZodType; headers?: ZodType };

export function validate(schemas: ValidationSchemas) {
  return (req: Request, res: Response, next: NextFunction) => {
    const validated: { body?: unknown; params?: unknown; query?: unknown; headers?: unknown } = {};

    if (schemas.body) validated.body = schemas.body.parse(req.body);
    if (schemas.params) validated.params = schemas.params.parse(req.params);
    if (schemas.query) validated.query = schemas.query.parse(req.query);
    // The schema only lists the headers it cares about, and zod drops the others (cookie, user-agent ...), so the validated
    // object never contains values the route did not ask for.
    if (schemas.headers) validated.headers = schemas.headers.parse(req.headers);

    res.locals.validated = validated;
    next();
  };
}
