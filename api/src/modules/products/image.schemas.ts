import z from "zod";
import { ALLOWED_IMAGE_TYPES } from "./image-signature.js";

// BODY of POST /products/:id/images/upload-url. The client only says what kind of file it wants to upload.
// It never sends a key, a size or a product id: the server decides those.
export const imageUploadRequestSchema = z.object({
  // z.enum accepts only the three strings in ALLOWED_IMAGE_TYPES (image/jpeg, image/png, image/webp).
  // The array has `as const`, so z.enum accepts it directly and its type is the union of those three strings.
  // IF THIS WERE z.string(): a client could ask for "image/svg+xml", and the API would create a ticket for it.
  // The error message is a fixed text, because the zod default message lists internal enum details.
  contentType: z.enum(ALLOWED_IMAGE_TYPES, { error: "Only JPEG, PNG or WebP images are allowed" }),
});

// URL params for routes that include an image id: /products/:id/images/:imageId/...
// Same coercion as productIdParamsSchema: URL parts arrive as strings, so z.coerce.number() converts "7" to 7 and
// rejects "abc", 0, -3 and 2.5.
// IF `imageId` WERE NOT VALIDATED: "abc" would reach Postgres and fail with error 22P02, which gives a vague 400/500.
export const productImageParamsSchema = z.object({
  id: z.coerce.number({ error: "Id must be a number" }).int().positive({ error: "Id must be a positive number" }),
  imageId: z.coerce
    .number({ error: "Image id must be a number" })
    .int()
    .positive({ error: "Image id must be a positive number" }),
});

export type ImageUploadRequest = z.infer<typeof imageUploadRequestSchema>;

// A product_images row exactly as Postgres returns it (snake_case, size_bytes can be NULL while status is 'pending').
export type ProductImageRow = {
  id: number;
  product_id: number;
  object_key: string;
  content_type: string;
  size_bytes: number | null;
  position: number;
  status: "pending" | "ready";
  created_at: Date;
  updated_at: Date;
};

// The shape the API uses internally (camelCase). `url` is not here yet: step 11 adds it once CloudFront exists.
export type ProductImage = {
  id: number;
  productId: number;
  objectKey: string;
  contentType: string;
  sizeBytes: number | null;
  position: number;
  status: "pending" | "ready";
  createdAt: Date;
  updatedAt: Date;
};

// What the API returns to callers for one image. It has the public `url`, and no objectKey or sizeBytes.
// IF THE FULL ProductImage WERE RETURNED: every public product response would reveal the internal S3 paths and upload details.
export type ProductImageView = {
  id: number;
  url: string;
  position: number;
  contentType: string;
};
