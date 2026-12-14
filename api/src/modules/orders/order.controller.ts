import type { Request, Response } from "express";
import { getAuthUser } from "../../middlewares/auth/auth.middleware.js";
import { cancelMyOrder, createOrder, getMyOrder, listMyOrders } from "./order.services.js";
import type { CreateOrderHeaders, CreateOrderInput, ListOrdersQuery } from "./order.schemas.js";

// A controller does three things: read the checked request data, call the service, choose the HTTP status code.
// It contains no rules and no SQL (the same rule as product.controller.ts).

// POST /api/v1/orders
export async function createOrderHandler(_req: Request, res: Response) {
  // The logged-in user, put on `res.locals` by requireAuth. The user id for the order ALWAYS comes from here.
  // IF IT CAME FROM THE REQUEST BODY: any user could place an order in another user's name.
  const user = getAuthUser(res);

  // The body, already checked and cleaned by validate() with createOrderSchema. This is where a `price` sent by a client
  // has already been removed.
  // IF THE HANDLER READ req.body DIRECTLY: it would skip validation.
  const body = res.locals.validated.body as CreateOrderInput;

  // The optional Idempotency-Key header, already checked by validate() with createOrderHeadersSchema.
  const headers = res.locals.validated.headers as CreateOrderHeaders;

  const { order, replayed } = await createOrder(user.id, body, headers["idempotency-key"]);

  // A repeated request with the same Idempotency-Key and the same order creates nothing, so it answers 200 (OK), not 201.
  // The header `Idempotent-Replayed: true` tells the client that this is the order from its first request.
  // IF A REPLAY ALSO ANSWERED 201: a client could not tell whether the second request created another order.
  if (replayed) {
    res.setHeader("Idempotent-Replayed", "true");
    res.status(200).json({ order });
    return;
  }

  // 201 = "created": the request created a new order.
  // Express 5 sends errors thrown by async functions to the global error handler on its own, so there is no try/catch here.
  res.status(201).json({ order });
}

// GET /api/v1/orders
export async function listOrdersHandler(_req: Request, res: Response) {
  const user = getAuthUser(res);
  // Express 5 makes req.query read-only, so the validated query values are on res.locals (the same as in the product list).
  const query = res.locals.validated.query as ListOrdersQuery;
  res.status(200).json(await listMyOrders(user.id, query));
}

// GET /api/v1/orders/:id
export async function getOrderHandler(_req: Request, res: Response) {
  const user = getAuthUser(res);
  const { id } = res.locals.validated.params as { id: number };
  res.status(200).json({ order: await getMyOrder(user.id, id) });
}

// POST /api/v1/orders/:id/cancel
export async function cancelOrderHandler(_req: Request, res: Response) {
  const user = getAuthUser(res);
  const { id } = res.locals.validated.params as { id: number };
  // 200 with the cancelled order, so the frontend can show the new status without another request.
  res.status(200).json({ order: await cancelMyOrder(user.id, id) });
}
