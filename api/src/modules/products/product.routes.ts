import { Router } from "express";
import { validate } from "../../middlewares/validate/validate.js";
import { requireAuth, requireRole } from "../../middlewares/auth/auth.middleware.js";
import {
  createProductSchema,
  listProductsQuerySchema,
  patchProductSchema,
  productIdParamsSchema,
} from "./product.schemas.js";
import {
  createProductHandler,
  deleteProductHandler,
  getProductHandler,
  listProductsHandler,
  updateProductHandler,
} from "./product.controller.js";

export const productRoute = Router();

// PUBLIC: anyone can browse. IF requireAuth WERE HERE: visitors couldn't see the shop without logging in.
productRoute.get("/", validate({ query: listProductsQuerySchema }), listProductsHandler);
productRoute.get("/:id", validate({ params: productIdParamsSchema }), getProductHandler);

// ADMIN: guards come BEFORE validate. IF validate CAME FIRST: an anonymous caller would get detailed field errors
// (learning your schema) before being told they aren't allowed. Order: who are you -> may you -> is the data valid.
productRoute.post("/", requireAuth, requireRole("admin"), validate({ body: createProductSchema }), createProductHandler);
productRoute.patch(
  "/:id",
  requireAuth,
  requireRole("admin"),
  validate({ params: productIdParamsSchema, body: patchProductSchema }),
  updateProductHandler,
);
productRoute.delete(
  "/:id",
  requireAuth,
  requireRole("admin"),
  validate({ params: productIdParamsSchema }),
  deleteProductHandler,
);
