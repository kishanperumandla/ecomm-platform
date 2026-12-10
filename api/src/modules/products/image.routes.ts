import { Router } from "express";
import { validate } from "../../middlewares/validate/validate.js";
import { requireAuth, requireRole } from "../../middlewares/auth/auth.middleware.js";
import { imageUploadLimiter } from "../../middlewares/rate-limit/rateLimiters.js";
import { productIdParamsSchema } from "./product.schemas.js";
import { imageUploadRequestSchema, productImageParamsSchema } from "./image.schemas.js";
import { confirmImageUploadHandler, deleteImageHandler, requestImageUploadHandler } from "./image.controller.js";

export const imageRoute = Router();

// Order in every route: who are you (requireAuth) -> may you (requireRole) -> rate limit -> is the data valid (validate)
// -> handler. This is the same order as the admin routes in product.routes.ts.
// The limiter is AFTER the two guards on purpose: only logged-in admins use up this counter. IF IT CAME FIRST: an anonymous
// caller sending requests from the same IP address as an admin could use up the admin's allowance.

imageRoute.post(
  "/:id/images/upload-url",
  requireAuth,
  requireRole("admin"),
  imageUploadLimiter,
  validate({ params: productIdParamsSchema, body: imageUploadRequestSchema }),
  requestImageUploadHandler,
);

imageRoute.post(
  "/:id/images/:imageId/confirm",
  requireAuth,
  requireRole("admin"),
  imageUploadLimiter,
  validate({ params: productImageParamsSchema }),
  confirmImageUploadHandler,
);

imageRoute.delete(
  "/:id/images/:imageId",
  requireAuth,
  requireRole("admin"),
  imageUploadLimiter,
  validate({ params: productImageParamsSchema }),
  deleteImageHandler,
);
