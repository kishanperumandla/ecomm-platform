import type { Request, Response } from "express";
import { createProduct, getProductById, listProducts, removeProduct, updateProduct } from "./product.service.js";
import type { CreateProductInput, ListProductsQuery, PatchProductInput } from "./product.schemas.js";

// CONTROLLERS: HTTP in, HTTP out. No rules, no SQL. They only read what `validate` already cleaned (res.locals.validated),
// call the service, and choose the status code.
// IF A CONTROLLER READ req.body / req.params DIRECTLY: it would skip validation (unknown keys, "abc" as an id).

export async function listProductsHandler(_req: Request, res: Response) {
  // Express 5 makes req.query read-only, which is why validated values live on res.locals.
  const query = res.locals.validated.query as ListProductsQuery;
  res.status(200).json(await listProducts(query));
}

export async function getProductHandler(_req: Request, res: Response) {
  const { id } = res.locals.validated.params as { id: number };
  res.status(200).json({ product: await getProductById(id) });
}

export async function createProductHandler(_req: Request, res: Response) {
  const body = res.locals.validated.body as CreateProductInput;
  res.status(201).json({ product: await createProduct(body) }); // 201 = created
}

export async function updateProductHandler(_req: Request, res: Response) {
  const { id } = res.locals.validated.params as { id: number };
  const body = res.locals.validated.body as PatchProductInput;
  res.status(200).json({ product: await updateProduct(id, body) });
}

export async function deleteProductHandler(_req: Request, res: Response) {
  const { id } = res.locals.validated.params as { id: number };
  await removeProduct(id);
  res.status(204).send(); // success, nothing to say
}
