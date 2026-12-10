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

import { imageRoute } from "./image.routes.js";

export const productRoute = Router();

// PUBLIC: anyone can browse. IF requireAuth WERE HERE: visitors couldn't see the shop without logging in.
productRoute.get("/", validate({ query: listProductsQuerySchema }), listProductsHandler);
productRoute.get("/:id", validate({ params: productIdParamsSchema }), getProductHandler);

// ADMIN: guards come BEFORE validate. IF validate CAME FIRST: an anonymous caller would get detailed field errors
// (learning your schema) before being told they aren't allowed. Order: who are you -> may you -> is the data valid.
productRoute.post(
  "/",
  requireAuth,
  requireRole("admin"),
  validate({ body: createProductSchema }),
  createProductHandler,
);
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

// The image routes have paths like /:id/images/upload-url. They start with the same prefix (/api/v1/products) as the other
// product routes, so they are attached to the same router. They do not clash with GET /:id because they have more path
// segments. IF THIS LINE WERE MISSING: the three image routes would not exist, and requests to them would get ROUTE_NOT_FOUND.
productRoute.use(imageRoute);
