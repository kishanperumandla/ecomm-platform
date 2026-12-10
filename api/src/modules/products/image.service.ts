import { randomUUID } from "node:crypto";
import { AppError } from "../../middlewares/app-errors/app.errors.js";
import {
  createUploadTicket,
  deleteObject,
  headObject,
  publicUrl,
  readFileStart,
} from "../../integrations/storage/storage.js";
import { IMAGE_EXTENSIONS, detectImageType, type ImageMimeType } from "./image-signature.js";
import {
  countReadyImages,
  deleteImageById,
  findImageById,
  findReadyImagesByProductIds,
  insertPendingImage,
  markImageReady,
  productExists,
} from "./image.repository.js";

import type { ProductImage, ProductImageView } from "./image.schemas.js";
// ... and add findReadyImagesByProductIds to the list imported from "./image.repository.js"

// The maximum number of CONFIRMED images per product. It is in this file, in one place.
// IF IT WERE WRITTEN IN SEVERAL FILES: one check could allow 8 and another 10, and nobody would notice.
const MAX_IMAGES_PER_PRODUCT = 8;

// Same idea as the notFound() helper in product.service.ts: one place that words this error.
function imageNotFound() {
  return AppError.notFound("PRODUCT_IMAGE_NOT_FOUND", "Image not found");
}

// ---------------------------------------------------------------------------------------------------------------
// REQUEST 1: POST /products/:id/images/upload-url
// The admin's browser says "I want to upload a PNG for product 12". This function answers with an upload ticket.
// ---------------------------------------------------------------------------------------------------------------
export async function requestImageUpload(productId: number, contentType: ImageMimeType) {
  // 1. The product must exist.
  // IF THIS CHECK WERE MISSING: the API would give a ticket for product 9999, the file would be uploaded to S3, and the
  // INSERT below would then fail on the foreign key, leaving a file in S3 with no database row pointing at it.
  if (!(await productExists(productId))) {
    throw AppError.notFound("PRODUCT_NOT_FOUND", "Product not found");
  }

  // 2. Stop at the limit. Only confirmed images count (see countReadyImages in the repository).
  // IF THIS CHECK WERE MISSING: one product could collect any number of images, and every product page would load them all.
  if ((await countReadyImages(productId)) >= MAX_IMAGES_PER_PRODUCT) {
    throw AppError.conflict("IMAGE_LIMIT_REACHED", `A product can have at most ${MAX_IMAGES_PER_PRODUCT} images`);
  }

  // 3. The server chooses the S3 object key: products/<product id>/<random uuid>.<extension>.
  // randomUUID() makes the name unpredictable and unique, so two uploads never overwrite each other.
  // IF THE CLIENT CHOSE THE NAME: it could send "../other/file.png" or the name of an existing image and overwrite it.
  // The extension comes from our own IMAGE_EXTENSIONS table, based on the type that passed validation.
  const objectKey = `products/${productId}/${randomUUID()}.${IMAGE_EXTENSIONS[contentType]}`;

  // 4. Create the upload ticket BEFORE inserting the row.
  // Creating a ticket only computes a signature; it changes nothing in S3 and nothing in the database.
  // IF THE ORDER WERE REVERSED (insert first): when the ticket call fails (S3 down), a 'pending' row would stay in the
  // database with no upload ever possible for it.
  const ticket = await createUploadTicket(objectKey, contentType);

  // 5. Save the pending row, so the confirm request (request 3) can find the key later.
  const image = await insertPendingImage({ productId, objectKey, contentType });

  // The response gives the browser the image id (needed for the confirm request) and the ticket (url + fields).
  return { imageId: image.id, upload: ticket };
}

// ---------------------------------------------------------------------------------------------------------------
// REQUEST 3: POST /products/:id/images/:imageId/confirm
// The browser sends this request automatically after its upload to S3 finished (request 2 goes browser -> S3 and
// never reaches our API). This function checks that the file really arrived and really is an image.
// ---------------------------------------------------------------------------------------------------------------
export async function confirmImageUpload(productId: number, imageId: number) {
  // 1. Find the row. Both ids are used, so an image of another product cannot be confirmed through this product's URL.
  const image = await findImageById(productId, imageId);
  if (!image) throw imageNotFound();

  // 2. Already confirmed: return it again. A repeated confirm request (a double click, a network retry) must be harmless.
  // IF THIS WERE MISSING: the second request would go on, and markImageReady would find no 'pending' row and fail.
  if (image.status === "ready") return image;

  // 3. Did the file arrive in S3? headObject returns undefined when no file exists under that key.
  // IF THIS CHECK WERE MISSING: someone could request a ticket, never upload, call confirm, and get a 'ready' row
  // that points at nothing (a broken image on the product page).
  const head = await headObject(image.objectKey);
  if (!head) {
    throw AppError.unprocessable("IMAGE_NOT_UPLOADED", "The file has not been uploaded yet");
  }

  // 4. Check the limit again. Request 1 checked it, but between request 1 and now, other uploads may have been confirmed.
  // IF THIS SECOND CHECK WERE MISSING: 8 tickets requested at 7 confirmed images could all be confirmed, giving 15.
  // Known gap: two confirm requests running at the same instant could both pass this check. Accepted for this project;
  // closing it fully would need a database lock or a counter column.
  if ((await countReadyImages(productId)) >= MAX_IMAGES_PER_PRODUCT) {
    throw AppError.conflict("IMAGE_LIMIT_REACHED", `A product can have at most ${MAX_IMAGES_PER_PRODUCT} images`);
  }

  // 5. Read the first 12 bytes of the stored file and detect its real type from them.
  // The type the client declared is not trusted: S3 only checked that the Content-Type HEADER matched, and a client can
  // put any bytes behind that header (your verify script showed this: fake.png was accepted with 204).
  const detected = detectImageType(await readFileStart(image.objectKey));
  if (detected === undefined || detected !== image.contentType) {
    // Not an image, or not the type that was declared. Delete the file from S3 first, then the row.
    // IF THE FILE WERE LEFT IN S3: you would store and pay for a file that may be an HTML page or an executable.
    // If deleteObject itself fails, it throws, the row stays 'pending', and the later cleanup job can remove both.
    await deleteObject(image.objectKey);
    await deleteImageById(image.id);
    throw AppError.unprocessable("IMAGE_INVALID", "The uploaded file is not a valid JPEG, PNG or WebP image");
  }

  // 6. All checks passed. Mark the row 'ready' with the real size that S3 reported.
  // markImageReady returns undefined if the row was no longer 'pending', which happens when a second confirm request for the
  // same image finished first. In that case the image is already ready, so read it and return it.
  const ready = await markImageReady(image.id, head.size);
  if (ready) return ready;

  const current = await findImageById(productId, imageId);
  if (!current) throw imageNotFound();
  return current;
}

// ---------------------------------------------------------------------------------------------------------------
// REQUEST: DELETE /products/:id/images/:imageId
// ---------------------------------------------------------------------------------------------------------------
export async function removeProductImage(productId: number, imageId: number) {
  const image = await findImageById(productId, imageId);
  if (!image) throw imageNotFound(); // IF IGNORED: deleting an image that does not exist would answer 204 (success)

  // Database row first, S3 file second.
  // IF THE ORDER WERE REVERSED (S3 first, then the row) and the row delete failed: the row would still exist, and the product
  // page would show an image whose file is gone.
  // WITH THIS ORDER, if the S3 delete fails: the row is already gone, so no product page shows the image; only an unused
  // file stays in S3, which costs a very small amount until a cleanup job removes it.
  // Also, the client gets an error response (503) in that case, even though the row was deleted. A repeated request
  // then returns 404.
  await deleteImageById(image.id);
  await deleteObject(image.objectKey);
}

// Converts one stored image into the public shape (see ProductImageView). This is the only place where an object key becomes a URL.
export function toImageView(image: ProductImage): ProductImageView {
  return { id: image.id, url: publicUrl(image.objectKey), position: image.position, contentType: image.contentType };
}

// Adds an `images` array to each product in a LIST. It uses ONE database query for all the products (the ANY($1) query from
// step 7), not one query per product.
// The generic `<T extends { id: number }>` means: accept any object that has a numeric id, and return the same object type plus
// `images`. The function therefore needs no knowledge of the Product type, and image.service.ts does not import product code.
export async function attachImages<T extends { id: number }>(
  products: T[],
): Promise<Array<T & { images: ProductImageView[] }>> {
  const images = await findReadyImagesByProductIds(products.map((product) => product.id));

  // Group the images by product id. A Map is used so that finding the images of one product is a single lookup.
  // The repository query has ORDER BY product_id, position, so the images in each group are already in display order.
  // IF THE GROUPING WERE DONE WITH images.filter(...) INSIDE products.map(...): it would scan all the images once per product.
  const byProduct = new Map<number, ProductImageView[]>();
  for (const image of images) {
    const group = byProduct.get(image.productId) ?? [];
    group.push(toImageView(image));
    byProduct.set(image.productId, group);
  }

  // `?? []`: a product with no images gets an empty array, not a missing field.
  // IF IT WERE OMITTED: the frontend would receive `images: undefined` (the field missing) for those products and need a check.
  return products.map((product) => ({ ...product, images: byProduct.get(product.id) ?? [] }));
}

// The same, for ONE product (the single-product and update responses).
// It is separate from attachImages because `const [first] = await attachImages([product])` would be typed as possibly
// undefined (your tsconfig has noUncheckedIndexedAccess), and the code would need a check for a case that cannot happen.
export async function attachImagesToOne<T extends { id: number }>(
  product: T,
): Promise<T & { images: ProductImageView[] }> {
  const images = await findReadyImagesByProductIds([product.id]);
  return { ...product, images: images.map(toImageView) };
}
