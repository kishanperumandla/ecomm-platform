import { Router } from "express";
import { validate } from "../../middlewares/validate/validate.js";
import { requireAuth } from "../../middlewares/auth/auth.middleware.js";
import {
  createOrderHeadersSchema,
  createOrderSchema,
  listOrdersQuerySchema,
  orderIdParamsSchema,
} from "./order.schemas.js";
import { cancelOrderHandler, createOrderHandler, getOrderHandler, listOrdersHandler } from "./order.controller.js";

export const orderRoute = Router();

// Every order route needs a logged-in user, so each one lists requireAuth. Any role may place an order: customers and
// admins are both just users here, so there is no requireRole.
// Order of the middlewares: who are you (requireAuth) -> is the data valid (validate) -> the handler.
// IF validate CAME FIRST: an anonymous caller would see the detailed field errors before being told to log in.
// `headers` is checked too: the optional Idempotency-Key header (see createOrderHeadersSchema).
orderRoute.post(
  "/",
  requireAuth,
  validate({ body: createOrderSchema, headers: createOrderHeadersSchema }),
  createOrderHandler,
);

// Both routes need a login, and both only ever return the logged-in user's own orders.
orderRoute.get("/", requireAuth, validate({ query: listOrdersQuerySchema }), listOrdersHandler);
orderRoute.get("/:id", requireAuth, validate({ params: orderIdParamsSchema }), getOrderHandler);

// POST, not PATCH or DELETE: cancelling is an action that changes stock, and the request needs no body.
orderRoute.post("/:id/cancel", requireAuth, validate({ params: orderIdParamsSchema }), cancelOrderHandler);
