import { AppError } from "../../middlewares/app-errors/app.errors.js";
import {
  deleteProductById,
  findAvailableProductById,
  findProducts,
  insertProduct,
  updateProductById,
} from "./product.repository.js";
import type { CreateProductInput, ListProductsQuery, PatchProductInput } from "./product.schemas.js";
import { attachImages, attachImagesToOne } from "./image.service.js";
// ONE helper so every "no such product" gives the exact same code and message.
// IF EACH FUNCTION WORDED IT ITSELF: the frontend would see PRODUCT_NOT_FOUND in one place and other text elsewhere.
function notFound() {
  return AppError.notFound("PRODUCT_NOT_FOUND", "Product not found");
}

export async function listProducts({ limit, offset, q }: ListProductsQuery) {
  const { items, total } = await findProducts({ limit, offset, q });
  return { data: await attachImages(items), total, limit, offset };
}

export async function getProductById(id: number) {
  const product = await findAvailableProductById(id);
  if (!product) throw notFound();
  return attachImagesToOne(product);
}

// A product that was just created cannot have images yet (images are uploaded in a second step). So the array is written
// as empty here, and no database query is made.
// IF THE `images` FIELD WERE LEFT OUT: the create response would have a different shape from the get and list responses.
export async function createProduct(input: CreateProductInput) {
  return { ...(await insertProduct(input)), images: [] };
}

export async function updateProduct(id: number, changes: PatchProductInput) {
  const product = await updateProductById(id, changes);
  if (!product) throw notFound();
  return attachImagesToOne(product);
}

export async function removeProduct(id: number) {
  // IF THE `false` WERE IGNORED: deleting a non-existent id would answer 204 "success", hiding a mistake in the client.
  if (!(await deleteProductById(id))) throw notFound();
}
