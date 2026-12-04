import { AppError } from "../../middlewares/app-errors/app.errors.js";
import {
  deleteProductById,
  findAvailableProductById,
  findProducts,
  insertProduct,
  updateProductById,
} from "./product.repository.js";
import type { CreateProductInput, ListProductsQuery, PatchProductInput } from "./product.schemas.js";

// ONE helper so every "no such product" gives the exact same code and message.
// IF EACH FUNCTION WORDED IT ITSELF: the frontend would see PRODUCT_NOT_FOUND in one place and other text elsewhere.
function notFound() {
  return AppError.notFound("PRODUCT_NOT_FOUND", "Product not found");
}

export async function listProducts({ limit, offset, q }: ListProductsQuery) {
  const { items, total } = await findProducts({ limit, offset, q });
  return { data: items, total, limit, offset }; // the list shape agreed in the roadmap
}

export async function getProductById(id: number) {
  const product = await findAvailableProductById(id);
  if (!product) throw notFound(); // the repository answered "nothing"; THIS layer decides that means 404
  return product;
}

export const createProduct = (input: CreateProductInput) => insertProduct(input);

export async function updateProduct(id: number, changes: PatchProductInput) {
  const product = await updateProductById(id, changes);
  if (!product) throw notFound();
  return product;
}

export async function removeProduct(id: number) {
  // IF THE `false` WERE IGNORED: deleting a non-existent id would answer 204 "success", hiding a mistake in the client.
  if (!(await deleteProductById(id))) throw notFound();
}
