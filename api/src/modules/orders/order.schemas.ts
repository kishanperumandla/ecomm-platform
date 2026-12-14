import z from "zod";

// ---------------------------------------------------------------------------------------------------------------
// STATUSES
// ---------------------------------------------------------------------------------------------------------------

// The statuses an order can have. This list is the same as the CHECK constraint `orders_status_check` in the database
// (pending, paid, shipped, delivered, cancelled). It is written once here and reused by the list filter below and by the types.
// `as const` tells TypeScript that this is exactly these five strings, not "some array of strings". That is what lets the
// OrderStatus type below be the five words instead of plain `string`.
// IF THE LIST HERE AND THE DATABASE CHECK DISAGREED: a status that passes validation here would be rejected by Postgres
// with a vaguer error.
export const ORDER_STATUSES = ["pending", "paid", "shipped", "delivered", "cancelled"] as const;

// "pending" | "paid" | "shipped" | "delivered" | "cancelled". With this type, TypeScript reports an error if you write
// `status === "canceled"` (a misspelling) somewhere in the code.
export type OrderStatus = (typeof ORDER_STATUSES)[number];

// ---------------------------------------------------------------------------------------------------------------
// LIMITS
// ---------------------------------------------------------------------------------------------------------------

// Named constants, so the numbers are in one place and the error messages below use the same number as the rule.
// IF THERE WERE NO UPPER LIMIT: one request could contain thousands of items, and the service would run several database
// statements for each one inside a single transaction, holding a database connection for a long time.
const MAX_ITEMS_PER_ORDER = 20;
const MAX_QUANTITY_PER_ITEM = 100;

// ---------------------------------------------------------------------------------------------------------------
// REQUEST VALIDATION
// ---------------------------------------------------------------------------------------------------------------

// One line of an order, as the client sends it: which product and how many. There is NO price field on purpose.
// The server reads the price from the products table. zod removes keys that are not listed here, so a client that sends
// { productId: 4, quantity: 1, price: 0.01 } gets its `price` thrown away.
// IF A `price` FIELD EXISTED HERE: anyone could buy any product for any price.
const orderItemSchema = z.object({
  productId: z
    .number({ error: "productId must be a number" })
    .int({ error: "productId must be a whole number" })
    .positive({ error: "productId must be a positive number" }),

  // At least 1: an order line with quantity 0 or -3 makes no sense. The database also has `order_items_quantity_check`
  // (quantity > 0); zod answers first with a friendly message naming the field.
  // IF `.int()` WERE MISSING: 1.5 items would be accepted, and Postgres would fail with an error about an integer column.
  quantity: z
    .number({ error: "quantity must be a number" })
    .int({ error: "quantity must be a whole number" })
    .min(1, { error: "quantity must be at least 1" })
    .max(MAX_QUANTITY_PER_ITEM, { error: `quantity cannot be more than ${MAX_QUANTITY_PER_ITEM}` }),
});

// BODY of POST /orders: { "items": [ { "productId": 4, "quantity": 2 }, ... ] }
export const createOrderSchema = z.object({
  items: z
    .array(orderItemSchema, { error: "items must be a list" })
    // IF `.min(1)` WERE MISSING: an empty order would be created, with no items and a total of 0.
    .min(1, { error: "An order needs at least one item" })
    .max(MAX_ITEMS_PER_ORDER, { error: `An order can have at most ${MAX_ITEMS_PER_ORDER} items` })
    // Each product can appear once. `new Set(...)` keeps only distinct values, so if the Set is smaller than the list,
    // at least one productId was repeated.
    // IF THIS CHECK WERE MISSING: the service would have to merge duplicates or decide which line wins, and stock checks
    // for the same product would run twice.
    .refine((items) => new Set(items.map((item) => item.productId)).size === items.length, {
      error: "Each product can appear only once in an order",
    }),
});

// URL PARAMS for /orders/:id. The id arrives as text ("7" or "abc"). `z.coerce.number()` converts it to a number, and
// `.int().positive()` rejects 0, -3, 2.5 and "abc".
// IF IT WERE MISSING: "abc" would reach Postgres and fail with a type error (22P02) instead of a clean 400.
export const orderIdParamsSchema = z.object({
  id: z.coerce.number({ error: "Id must be a number" }).int().positive({ error: "Id must be a positive number" }),
});

// QUERY STRING of GET /orders: ?limit=10&offset=0&status=pending (all optional).
// Same paging rules as the product list. `.default()` fills in a missing value.
// IF `.max(100)` WERE MISSING: ?limit=1000000 would load every order of the user in one response.
export const listOrdersQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  // Only the five known statuses. `.optional()`: no status filter means "all of my orders".
  status: z.enum(ORDER_STATUSES, { error: "Unknown status" }).optional(),
});

// HEADERS of POST /orders. The only one we read is `Idempotency-Key` (Node lowercases header names, hence "idempotency-key").
// It is OPTIONAL: a request without it behaves exactly as before. A client that wants retry protection sends a fresh unique
// value (for example a UUID) for each order it means to place, and sends THE SAME value when it retries that order.
// Allowed: 1 to 100 letters, digits and the characters - _ : . (a UUID fits). No spaces or other characters.
// IF IT WERE ANY STRING: a 1 MB header value, or odd characters, would be stored in the database and written to the logs.
export const createOrderHeadersSchema = z.object({
  "idempotency-key": z
    .string()
    .regex(/^[A-Za-z0-9_:.-]{1,100}$/, {
      error: "Idempotency-Key must be 1 to 100 characters: letters, digits, - _ : .",
    })
    .optional(),
});

// The types the request values have AFTER validation. Controllers and services use these names.
export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type CreateOrderHeaders = z.infer<typeof createOrderHeadersSchema>;
export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;

// ---------------------------------------------------------------------------------------------------------------
// DATABASE ROWS (what Postgres returns, with the database's column names)
// ---------------------------------------------------------------------------------------------------------------

// One row of the `orders` table.
// total_price is a STRING because the column is NUMERIC, and the pg library returns NUMERIC as text so that no precision
// is lost (the same as `price` in ProductRow).
export type OrderRow = {
  id: number;
  user_id: number;
  total_price: string;
  status: OrderStatus;
  created_at: Date;
  updated_at: Date;
};

// One line of an order, read together with the product's name (the query joins `order_items` with `products`).
// unit_price is the price saved at purchase time, also a string for the same reason.
export type OrderItemRow = {
  product_id: number;
  product_name: string;
  quantity: number;
  unit_price: string;
};

// ---------------------------------------------------------------------------------------------------------------
// API RESPONSE SHAPES (what the client receives: camelCase, money as numbers)
// ---------------------------------------------------------------------------------------------------------------

// An order without its lines. The order LIST returns this, so the list stays small.
export type Order = {
  id: number;
  status: OrderStatus;
  totalPrice: number;
  createdAt: Date;
  updatedAt: Date;
};

// One line of an order. unitPrice is what the customer paid per unit, even if the product's price changed later.
export type OrderItem = {
  productId: number;
  productName: string;
  quantity: number;
  unitPrice: number;
};

// An order together with its lines. POST /orders and GET /orders/:id return this.
// `Order & { items: ... }` means: everything in Order, plus an `items` list.
export type OrderWithItems = Order & {
  items: OrderItem[];
};
