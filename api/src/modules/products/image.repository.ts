import { query } from "../../db.js";
import type { ProductImage, ProductImageRow } from "./image.schemas.js";

// Same practice as product.repository.ts: the column list is written once, and there is no `SELECT *`.
// IF `SELECT *` WERE USED: a column added to product_images later would be returned by every query without anyone choosing that.
const COLUMNS = "id, product_id, object_key, content_type, size_bytes, position, status, created_at, updated_at";

// Used by the upload-url route before it creates a ticket. Answers: does a product row with this id exist?
// `SELECT 1 ... LIMIT 1` only checks for existence and does not load the product's columns.
// IF THIS CHECK DID NOT EXIST: the API would hand out an upload ticket for product 9999. The file would be uploaded to S3,
// and the INSERT would then fail with a foreign key error (23503), leaving an object in S3 with no row pointing at it.
export async function productExists(productId: number): Promise<boolean> {
  const result = await query(`SELECT 1 FROM products WHERE id = $1 LIMIT 1`, [productId], { operation: "read" });
  return (result.rowCount ?? 0) > 0;
}

// Counts the images that are already confirmed. The service compares this number with the maximum of 8.
// `::int` converts the bigint that COUNT returns (pg gives it as a string like "3") into a number. This is the same as in
// findProducts. IF OMITTED: the service would compare the string "3" with 8.
// Only 'ready' rows are counted. IF PENDING ROWS WERE COUNTED: abandoned uploads (a ticket was issued, the file never
// arrived) would use up the limit permanently until a cleanup job exists.
export async function countReadyImages(productId: number): Promise<number> {
  const result = await query<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM product_images WHERE product_id = $1 AND status = 'ready'`,
    [productId],
    { operation: "read" },
  );
  return result.rows[0]?.total ?? 0;
}

// Saves the row for an upload ticket that was just issued. status and position use the column defaults ('pending', 0),
// and size_bytes stays NULL because the file has not been uploaded yet.
export async function insertPendingImage(input: {
  productId: number;
  objectKey: string;
  contentType: string;
}): Promise<ProductImage> {
  const result = await query<ProductImageRow>(
    `INSERT INTO product_images (product_id, object_key, content_type)
     VALUES ($1, $2, $3)
     RETURNING ${COLUMNS}`,
    [input.productId, input.objectKey, input.contentType],
    { operation: "create" },
  );
  const row = result.rows[0];
  if (!row) throw new Error("INSERT INTO product_images returned no row"); // same pattern as the other repositories
  return toProductImage(row);
}

// Finds one image by its id AND its product id.
// Both conditions matter. The route is /products/:id/images/:imageId/confirm. IF THE QUERY USED ONLY imageId: a request to
// /products/1/images/50/confirm would act on image 50 even though image 50 belongs to product 2.
// Returns undefined when no row matches, and the service turns that into a 404.
export async function findImageById(productId: number, imageId: number): Promise<ProductImage | undefined> {
  const result = await query<ProductImageRow>(
    `SELECT ${COLUMNS} FROM product_images WHERE id = $1 AND product_id = $2`,
    [imageId, productId],
    { operation: "read" },
  );
  const row = result.rows[0];
  return row ? toProductImage(row) : undefined;
}

// Called after the confirm step has verified the file in S3. One UPDATE statement does three things:
//   1. sets size_bytes to the real size S3 reported,
//   2. sets status to 'ready',
//   3. sets position to (highest position among this product's ready images) + 1, or 0 if there are none yet.
// `WHERE id = $2 AND status = 'pending'`: only a pending row can be marked ready. IF THE status CONDITION WERE MISSING:
// a second confirm request for the same image would run the UPDATE again and give the image a new position.
// Returns undefined when no pending row matched, and the service decides which error that means.
export async function markImageReady(imageId: number, sizeBytes: number): Promise<ProductImage | undefined> {
  const result = await query<ProductImageRow>(
    `UPDATE product_images AS pi
        SET size_bytes = $1,
            status = 'ready',
            position = COALESCE(
              (SELECT MAX(other.position) + 1 FROM product_images AS other
                WHERE other.product_id = pi.product_id AND other.status = 'ready'),
              0)
      WHERE pi.id = $2 AND pi.status = 'pending'
      RETURNING ${COLUMNS}`,
    [sizeBytes, imageId],
    { operation: "update" },
  );
  const row = result.rows[0];
  return row ? toProductImage(row) : undefined;
}

// Deletes one row. Returns true if a row was deleted and false if no row had this id.
// The service deletes the S3 object separately. This function only touches the database.
export async function deleteImageById(imageId: number): Promise<boolean> {
  const result = await query(`DELETE FROM product_images WHERE id = $1`, [imageId], { operation: "delete" });
  return (result.rowCount ?? 0) > 0;
}

// Loads the ready images for MANY products with ONE query. Used when the product list is returned (step 12).
// `= ANY($1::int[])` means "product_id is any value in this array". The `::int[]` converts the JavaScript array we pass into a
// Postgres integer array.
// IF THE LIST CODE CALLED A SINGLE-PRODUCT QUERY ONCE PER PRODUCT: a page of 20 products would run 20 extra queries, one per
// product. With this function it runs 1.
// ORDER BY product_id, position: images of the same product come out grouped and in display order.
export async function findReadyImagesByProductIds(productIds: number[]): Promise<ProductImage[]> {
  if (productIds.length === 0) return []; // IF OMITTED: a pointless query runs for an empty list
  const result = await query<ProductImageRow>(
    `SELECT ${COLUMNS} FROM product_images
      WHERE product_id = ANY($1::int[]) AND status = 'ready'
      ORDER BY product_id, position`,
    [productIds],
    { operation: "read" },
  );
  return result.rows.map(toProductImage);
}

// Converts a database row (snake_case) into the camelCase shape the rest of the API uses.
function toProductImage(row: ProductImageRow): ProductImage {
  return {
    id: row.id,
    productId: row.product_id,
    objectKey: row.object_key,
    contentType: row.content_type,
    sizeBytes: row.size_bytes,
    position: row.position,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
