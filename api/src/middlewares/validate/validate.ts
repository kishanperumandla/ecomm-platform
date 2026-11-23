import type { NextFunction, Request, Response } from "express";
import type { ZodType } from "zod";

// Which parts of the request this route wants checked. Every part is optional.
type ValidationSchemas = { body?: ZodType; params?: ZodType; query?: ZodType };

export function validate(schemas: ValidationSchemas) {
  return (req: Request, res: Response, next: NextFunction) => {
    const validated: { body?: unknown; params?: unknown; query?: unknown } = {};

    if (schemas.body) validated.body = schemas.body.parse(req.body);
    if (schemas.params) validated.params = schemas.params.parse(req.params);
    if (schemas.query) validated.query = schemas.query.parse(req.query);

    res.locals.validated = validated;
    next();
  };
}
