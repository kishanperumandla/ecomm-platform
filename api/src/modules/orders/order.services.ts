import { withTransaction, type DbConnection } from "../../db.js";
import { AppError } from "../../middlewares/app-errors/app.errors.js";
import {
  findOrderByIdempotencyKey,
  findOrderForUser,
  findOrderItems,
  findOrdersByUser,
  findProductStock,
  insertOrder,
  insertOrderItem,
  lockOrderForUser,
  markOrderCancelled,
  restoreStockForOrder,
  setOrderTotal,
  takeStock,
} from "./order.repository.js";
import type { CreateOrderInput, ListOrdersQuery, OrderItem, OrderWithItems } from "./order.schemas.js";

// Called when takeStock changed no row. It finds out WHY and builds the matching error. It does not throw by itself; the
// caller throws what it returns (see the loop below).
// It runs on the same `connection` as the rest of the transaction, so it sees the same data as the failed UPDATE.
async function buildStockError(connection: DbConnection, productId: number, wantedQuantity: number): Promise<AppError> {
  const product = await findProductStock(connection, productId);

  // No such product, or a hidden one: the same code and message for both, so a client cannot discover hidden products.
  if (!product || !product.isAvailable) {
    const message = `Product ${productId} is not available`;
    // `details` is sent to the client. The shape [{ field, message }] is the same as in validation errors.
    return AppError.unprocessable("PRODUCT_NOT_AVAILABLE", message, { details: [{ field: "productId", message }] });
  }

  // The product exists and is available, so the stock was too low.
  const message = `Not enough stock for "${product.name}": ${product.stockQuantity} left, ${wantedQuantity} requested`;
  return AppError.unprocessable("INSUFFICIENT_STOCK", message, { details: [{ field: "productId", message }] });
}

// What createOrder returns. `replayed` is true when NO new order was created because the same Idempotency-Key had already been
// used for this same order; `order` is then the order created the first time. The controller uses it to choose the status code.
type CreateOrderResult = { order: OrderWithItems; replayed: boolean };

// Is this saved order the same as the order the client is asking for now? Both lists are in ascending productId order (the
// saved lines were inserted in that order, and `lines` is sorted before this is called), so comparing them position by position
// is enough.
function isSameOrder(savedItems: OrderItem[], lines: { productId: number; quantity: number }[]): boolean {
  if (savedItems.length !== lines.length) return false;
  return savedItems.every((item, index) => {
    const line = lines[index];
    return line !== undefined && item.productId === line.productId && item.quantity === line.quantity;
  });
}

// Places an order for one user. Returns the finished order with its lines.
// `userId` comes from the logged-in user (res.locals.user), NOT from the request body.
// `idempotencyKey` is the optional Idempotency-Key header. With a key, sending the same order twice creates it only once.
export async function createOrder(
  userId: number,
  input: CreateOrderInput,
  idempotencyKey: string | undefined,
): Promise<CreateOrderResult> {
  // Handle the products in ascending productId order, whatever order the client sent them.
  // WHY: the UPDATE in takeStock locks the product row until the transaction ends. If buyer A orders products 1 then 2, and
  // buyer B orders 2 then 1, then A holds the lock on 1 and waits for 2, while B holds 2 and waits for 1. Neither can
  // continue (a "deadlock"), and Postgres cancels one of them with an error. When everyone locks in the same order, one
  // buyer simply waits for the other to finish.
  // `[...input.items]` makes a copy first, because .sort() changes the array it is called on, and the input should stay as it was.
  const lines = [...input.items].sort((a, b) => a.productId - b.productId);

  // IDEMPOTENCY: if this user already placed an order with this key, do not place another one.
  // IF THIS BLOCK DID NOT EXIST: a double click or a retry after a lost response would take stock twice and create two orders.
  if (idempotencyKey !== undefined) {
    const existing = await findOrderByIdempotencyKey(userId, idempotencyKey);
    if (existing) {
      const savedItems = await findOrderItems(existing.id);

      // Same key but a different order (other products or quantities): that is a mistake in the client, for example a key that
      // is reused for every order. Returning the old order would silently hide that the new items were NOT ordered.
      if (!isSameOrder(savedItems, lines)) {
        throw AppError.unprocessable(
          "IDEMPOTENCY_KEY_REUSED",
          "This Idempotency-Key was already used for a different order. Use a new key for a new order.",
        );
      }

      // Same key, same order: it is a retry. Return the order from the first request. No stock is taken.
      return { order: { ...existing, items: savedItems }, replayed: true };
    }
  }

  // Everything inside this function either happens completely (COMMIT) or not at all (ROLLBACK).
  // `{ operation: "create" }` tells the database error translation that a foreign key problem means "something we point at
  // does not exist", not "something is still in use".
  // Two requests with the same key at the same moment can both pass the check above. The unique constraint then makes the
  // second INSERT fail, the second transaction is rolled back (its stock changes are undone), and that client receives
  // IDEMPOTENCY_KEY_IN_USE. When it retries, the check above finds the first request's order.
  const order = await withTransaction(
    async (connection) => {
      const orderId = await insertOrder(connection, userId, idempotencyKey);
      const items: OrderItem[] = [];

      // A normal `for` loop with `await`, NOT Promise.all. One connection runs one statement at a time, so running the
      // lines "in parallel" would not be faster, and it would make it unclear which product failed first.
      for (const line of lines) {
        const product = await takeStock(connection, line.productId, line.quantity);

        // Nothing was changed: unknown product, hidden product, or too little stock.
        // `throw await ...`: first wait for buildStockError to finish its query, then throw the error it returns.
        // This throw leaves the function, so withTransaction rolls back the order row and the stock taken for earlier lines.
        // IF THE ERROR WERE ONLY RETURNED AND NOT THROWN: the loop would continue and the order would be saved without this product.
        if (!product) throw await buildStockError(connection, line.productId, line.quantity);

        // Save the line with the price that takeStock just read from the products table (the price SNAPSHOT).
        await insertOrderItem(connection, {
          orderId,
          productId: line.productId,
          quantity: line.quantity,
          unitPrice: product.unitPrice,
        });

        // Build the response line from data we already have, so no extra query is needed.
        items.push({
          productId: line.productId,
          productName: product.name,
          quantity: line.quantity,
          unitPrice: Number(product.unitPrice),
        });
      }

      // All lines are saved. Let Postgres add up the total, and get the finished order back.
      const finishedOrder = await setOrderTotal(connection, orderId);
      return { ...finishedOrder, items };
    },
    { operation: "create" },
  );

  return { order, replayed: false };
}

// The list shape agreed in the roadmap and used by the product list: { data, total, limit, offset }.
export async function listMyOrders(userId: number, filters: ListOrdersQuery) {
  const { items, total } = await findOrdersByUser(userId, filters);
  return { data: items, total, limit: filters.limit, offset: filters.offset };
}

// One order of this user, with its lines.
export async function getMyOrder(userId: number, orderId: number): Promise<OrderWithItems> {
  const order = await findOrderForUser(orderId, userId);

  // 404, not 403, for both "no such order" and "someone else's order". With 403, an attacker could test order ids and learn
  // which ones exist.
  if (!order) throw AppError.notFound("ORDER_NOT_FOUND", "Order not found");

  // Only reached for an order that belongs to the user, so reading its lines without a user check is safe.
  const items = await findOrderItems(order.id);
  return { ...order, items };
}

// Cancels one of the user's own orders and gives its stock back. Returns the cancelled order with its lines.
export async function cancelMyOrder(userId: number, orderId: number): Promise<OrderWithItems> {
  // The whole block is one transaction: either the stock comes back AND the status changes, or neither happens.
  // IF THEY WERE TWO SEPARATE STATEMENTS WITHOUT A TRANSACTION: a failure between them could give the stock back while the
  // order still says "pending", or mark the order cancelled while the stock stays reduced.
  const cancelledOrder = await withTransaction(
    async (connection) => {
      // Find the order, lock it, and check that it belongs to this user.
      const order = await lockOrderForUser(connection, orderId, userId);
      // 404 for "no such order" and for "someone else's order", the same as in getMyOrder.
      if (!order) throw AppError.notFound("ORDER_NOT_FOUND", "Order not found");

      // Only a pending order can be cancelled. The message includes the current status so the user understands why.
      // IF THIS CHECK WERE MISSING: a shipped or already cancelled order could be cancelled, and the stock would be given back
      // for goods that have left the warehouse, or twice.
      if (order.status !== "pending") {
        throw AppError.unprocessable(
          "ORDER_INVALID_STATE",
          `Only a pending order can be cancelled. This order is "${order.status}".`,
        );
      }

      await restoreStockForOrder(connection, order.id);
      return markOrderCancelled(connection, order.id);
    },
    // The same meaning as in createOrder: it tells the database error translation what kind of operation failed.
    { operation: "update" },
  );

  // The lines are read AFTER the transaction has ended and its connection has been given back. Reading them inside would use a
  // second connection while the first is still reserved. The lines of an order never change, so reading them later is safe.
  const items = await findOrderItems(cancelledOrder.id);
  return { ...cancelledOrder, items };
}
