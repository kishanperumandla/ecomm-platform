# Media storage: product images

How product images are uploaded, stored and served. Written 2026-12-09, after the image feature was built and tested
with a real AWS S3 bucket and a CloudFront distribution.

## The rule that shapes everything

The image **bytes** are never stored in Postgres and never pass through the API server. They live in an S3 bucket. The
database stores one row per image (table `product_images`) with the S3 **object key** (the file's path inside the bucket,
for example `products/4/25df47d5-91f0-458f-b40f-a1c3a93620b3.png`) and some metadata.

Why: image bytes in the database make the database large and slow to back up. Image bytes passing through the API would use
the API's memory and bandwidth for every upload. With a presigned POST, the browser uploads straight to S3.

## The three AWS parts

- **S3 bucket** (`STORAGE_BUCKET`, region `STORAGE_REGION`): private, "Block all public access" is ON. Nobody can read the files
  through the S3 address.
- **IAM user** (local development only): has the keys in `STORAGE_ACCESS_KEY_ID` and `STORAGE_SECRET_ACCESS_KEY`. Its policy allows
  `PutObject`, `GetObject` and `DeleteObject` on `products/*`, and `ListBucket` on the bucket. In production the server uses an
  IAM role instead, so those two settings stay empty and the AWS SDK finds the role by itself.
- **CloudFront distribution** (`MEDIA_PUBLIC_BASE_URL`): the public address that serves the files. It reads the private bucket
  through an Origin Access Control (OAC). The bucket policy allows `s3:GetObject` on `products/*` only for this distribution
  (the policy's `Condition` names the distribution's ARN).
- The bucket also has a CORS rule that allows browser POST requests from the frontend's origin, which the direct upload needs.

## The upload flow (three requests)

1. `POST /api/v1/products/:id/images/upload-url` (admin). Body: `{ "contentType": "image/png" }`.
   The API checks that the product exists and that it has fewer than 8 confirmed images, generates the key
   `products/<productId>/<uuid>.<ext>`, creates an upload ticket (presigned POST), saves a `product_images` row with status
   `pending`, and returns `{ imageId, upload: { url, fields } }`.
2. The browser sends a multipart form to `upload.url` containing every entry of `upload.fields` plus the file (the file field must
   be last). This request goes browser to S3 and never reaches the API. S3 enforces the ticket's rules itself: size from 1 byte to
   5 MB, the exact `Content-Type`, the exact key, and a 5-minute expiry. S3 answers `204`.
3. `POST /api/v1/products/:id/images/:imageId/confirm` (admin). The frontend sends it automatically after step 2 succeeds.
   The API checks, in order: the row exists for this product; it is not already `ready` (a repeated confirm returns the same
   image); the file exists in S3 (`HeadObject`); the product is still under the limit; the first 12 bytes of the file are a real
   JPEG, PNG or WebP signature that matches the declared type. If the bytes are wrong, the S3 file and the row are deleted and
   the answer is `IMAGE_INVALID`. If everything passes, the row becomes `ready` with the real size and the next `position`.

Why step 3 exists: S3 only checks the `Content-Type` header of the form, not the file's contents. In testing, a text file named
`fake.png` was accepted by S3 with `204`, and only the byte check in step 3 rejected it.

`DELETE /api/v1/products/:id/images/:imageId` (admin) deletes the row first and then the S3 file.

## Serving images

Product responses (`GET /products`, `GET /products/:id`, create and update) include
`images: [{ id, url, position, contentType }]`, only for `ready` images, in `position` order. The `url` is
`MEDIA_PUBLIC_BASE_URL` + `/` + object key, built by `publicUrl()` in `integrations/storage/storage.ts`. The database stores only the key, so
changing the domain (for example to a custom domain) is a single `.env` change.

## Settings (api/.env)

`STORAGE_BUCKET`, `STORAGE_REGION`, `STORAGE_ACCESS_KEY_ID` and `STORAGE_SECRET_ACCESS_KEY` (both or neither),
`MEDIA_PUBLIC_BASE_URL` (no trailing slash needed; the schema removes it). All are validated at startup in `envSchema.ts`.

## Limits and rules

Allowed types: JPEG, PNG, WebP. No SVG (it can contain scripts) and no GIF. Maximum 5 MB per file
(`MAX_IMAGE_BYTES` in `storage.ts` and the `product_images_size_bytes_check` constraint). Maximum 8 confirmed images per product
(`MAX_IMAGES_PER_PRODUCT` in `image.service.ts`).

## Code map

- `db/migration/product_images/V20261207174159__create_product_images.sql`: the table.
- `api/src/integrations/storage/storage.ts`: all S3 calls (the only file that imports the AWS SDK). Every S3 failure becomes an
  `AppError`; 4xx from S3 (except 429) becomes a 500, anything else a 503.
- `api/src/modules/products/image-signature.ts`: allowed types, extensions, `detectImageType`.
- `image.schemas.ts`, `image.repository.ts`, `image.service.ts`, `image.controller.ts`, `image.routes.ts`: the layers, the same
  structure as the product module. `imageUploadLimiter` (30 requests per 15 minutes per IP) is in `rateLimiters.ts`.

## Error codes

`IMAGE_LIMIT_REACHED` (409), `PRODUCT_IMAGE_NOT_FOUND` (404), `IMAGE_NOT_UPLOADED` (422), `IMAGE_INVALID` (422). See `error-codes.md`.
The `product_images` constraints are not in `pgErrors.ts` on purpose: only a bug in our own code can break them, and the generic
`CONSTRAINT_VIOLATION` fallback covers that.

## Known gaps (not done yet)

- **Orphans:** a `pending` row (a ticket was issued, the file never arrived or was never confirmed) stays forever, and so does its
  S3 file if one was uploaded. A cleanup job should delete `pending` rows older than about an hour, together with their S3 objects.
  A failed `deleteObject` after a successful row delete also leaves an unused S3 file.
- **Race:** two confirm requests for different images of the same product, running at the same instant, can both pass the limit check
  and exceed 8. Closing it needs a database lock or a counter.
- **No resizing, no thumbnails, no EXIF stripping.** Photos from phones can contain GPS location in their EXIF data.
- **No `Cache-Control` header** is set on uploaded files, so CloudFront uses its default caching time. Keys are unique and never
  reused, so a long cache time (`public, max-age=31536000, immutable`) would be safe.
- **No automated test** covers this flow; it was verified with `curl` only.
- The IAM user's keys are for local development only. In production use an IAM role on the server.
