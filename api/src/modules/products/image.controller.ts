import type { Request, Response } from "express";
import { confirmImageUpload, removeProductImage, requestImageUpload, toImageView } from "./image.service.js";
import type { ImageUploadRequest } from "./image.schemas.js";

// Request 1: the admin's browser asks for an upload ticket for product :id.
export async function requestImageUploadHandler(_req: Request, res: Response) {
  const { id } = res.locals.validated.params as { id: number };
  const { contentType } = res.locals.validated.body as ImageUploadRequest;
  // 201 (created): this request creates a row in product_images, with status 'pending'.
  res.status(201).json(await requestImageUpload(id, contentType));
}

// Request 3: the browser reports that its upload to S3 is finished, and the API verifies the file.
export async function confirmImageUploadHandler(_req: Request, res: Response) {
  const { id, imageId } = res.locals.validated.params as { id: number; imageId: number };
  // 200 (OK), not 201: no new row is created here; an existing row changes from 'pending' to 'ready'.
  res.status(200).json({ image: toImageView(await confirmImageUpload(id, imageId)) });
}

export async function deleteImageHandler(_req: Request, res: Response) {
  const { id, imageId } = res.locals.validated.params as { id: number; imageId: number };
  await removeProductImage(id, imageId);
  res.status(204).send(); // success, nothing to return
}
