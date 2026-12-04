import z from "zod";

// Limits mirror the database (products table). zod is the friendly first line of defence (a 400 naming the field);
// the DB CHECKs are the last one. IF THEY DISAGREED: a value passing zod would fail in Postgres with a vaguer error.
const nameSchema = z
  .string({ error: "Name is required" })
  .trim() // IF OMITTED: "  Shoes " is stored with the spaces, and the DB rule `char_length(trim(name)) > 0` can't catch it.
  .min(1, { error: "Name is required" })
  .max(100, { error: "Name must be 100 characters or less" }); // column is VARCHAR(100)

const priceSchema = z
  .number({ error: "Price must be a number" })
  .min(0, { error: "Price cannot be negative" }) // matches products_price_check
  // NUMERIC(10,2) holds at most 8 digits before the decimal point. IF OMITTED: 1e12 passes zod and fails in Postgres (22003).
  .max(99_999_999.99, { error: "Price is too large" })
  // At most 2 decimal places. IF OMITTED: 19.999 would be silently rounded by the database, so the stored price differs
  // from what the admin typed.
  .multipleOf(0.01, { error: "Price can have at most 2 decimal places" });

const stockSchema = z
  .number({ error: "Stock must be a number" })
  .int({ error: "Stock must be a whole number" }) // IF OMITTED: 2.5 items in stock.
  .min(0, { error: "Stock cannot be negative" }) // matches products_stock_quantity_check
  .max(2_147_483_647, { error: "Stock is too large" }); // Postgres INT limit. IF OMITTED: 22003 from the database.

export const createProductSchema = z.object({
  name: nameSchema,
  description: z.string().trim().max(300, { error: "Description must be 300 characters or less" }).optional(),
  price: priceSchema,
  // Matches the column default (0). IF `.default(0)` WERE MISSING: leaving stock out would be a validation error.
  stockQuantity: stockSchema.default(0),
});

// PATCH: every field optional (send only what changes), but an EMPTY body is rejected.
// `.partial()` makes all fields optional. The `.refine` blocks `{}` and `{ "foo": 1 }` (z.object drops unknown keys,
// leaving {}).
// IF THE REFINE WERE MISSING: an empty PATCH would reach the repository with nothing to change.
// `stockQuantity` loses its default here: IF IT KEPT `.default(0)`, every PATCH without stock would silently RESET stock to 0.
export const patchProductSchema = z
  .object({
    name: nameSchema.optional(),
    description: z.string().trim().max(300, { error: "Description must be 300 characters or less" }).optional(),
    price: priceSchema.optional(),
    stockQuantity: stockSchema.optional(),
    isAvailable: z.boolean({ error: "isAvailable must be true or false" }).optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    error: "Send at least one field to update",
  });

// :id from the URL arrives as a STRING ("7", or "abc"). coerce turns it into a number; int + positive rejects 0, -3, 2.5, "abc".
// IF IT WERE MISSING: "abc" reaches Postgres, which fails with 22P02 and answers a vague error instead of a clean 400.
export const productIdParamsSchema = z.object({
  id: z.coerce.number({ error: "Id must be a number" }).int().positive({ error: "Id must be a positive number" }),
});

// Query string values are strings too. `.default()` fills in a missing value.
// limit max 100: IF IT HAD NO CAP: ?limit=1000000 would make one request load the whole table and slow everyone down.
export const listProductsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  q: z.string().trim().min(1).max(100).optional(), // search text. IF UNCAPPED: someone sends a 1 MB search string.
});

export type CreateProductInput = z.infer<typeof createProductSchema>;
export type PatchProductInput = z.infer<typeof patchProductSchema>;
export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;

// The row as Postgres returns it. price is a STRING because NUMERIC would lose precision as a JS number.
export type ProductRow = {
  id: number;
  product_name: string;
  product_description: string | null;
  price: string;
  stock_quantity: number;
  is_available: boolean;
  created_at: Date;
  updated_at: Date;
};

// The shape the API returns (camelCase, price as a number).
export type Product = {
  id: number;
  name: string;
  description: string | null;
  price: number;
  stockQuantity: number;
  isAvailable: boolean;
  createdAt: Date;
  updatedAt: Date;
};
