import { S3Client, DeleteObjectCommand, HeadObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { env } from "../../config/envSchema.js";
import { AppError } from "../../middlewares/app-errors/app.errors.js";

// Piece 1: imports and the client

// Hard ceiling for one image. It lives here, in ONE place, and goes into the upload ticket below.
// IF IT WERE WRITTEN IN SEVERAL FILES: the ticket might allow 5 MB while a schema says 8 MB, and nobody notices.
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// How long an upload ticket stays valid, in seconds.
// IF IT WERE VERY LONG (a day): a ticket that leaks, say in a browser history or a log, could be used for a whole day.
// IF IT WERE TOO SHORT (10 seconds): a slow connection or a big photo would fail the upload halfway.
const UPLOAD_TICKET_SECONDS = 300;

// ONE client for the whole app. It holds connection settings, so creating a new one per request would be slow and wasteful.
const s3 = new S3Client({
  region: env.STORAGE_REGION, // IF WRONG: S3 answers "the bucket is in another region" (a 301 redirect error)
  // Include credentials only when both keys exist. When absent (production), the SDK finds an IAM role by itself.
  // The conditional spread is needed because `exactOptionalPropertyTypes` forbids passing `credentials: undefined`.
  ...(env.STORAGE_ACCESS_KEY_ID && env.STORAGE_SECRET_ACCESS_KEY
    ? { credentials: { accessKeyId: env.STORAGE_ACCESS_KEY_ID, secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY } }
    : {}),
});

// Piece 2: turning S3 failures into our own errors

// Every S3 call in this file passes its failure through this function, so the rest of the app only ever sees AppError.
// (Your globalErrorHandler's rule: provider details never leak past the adapter.)
function toStorageError(err: unknown): AppError {
  // AWS errors carry the HTTP status that S3 answered with, under `$metadata`. Network failures carry none.
  const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;

  // 4xx (except 429) means OUR side is wrong: bad keys, a missing permission, a wrong bucket name. A retry won't fix it,
  // so the answer is a plain 500 and the real reason goes only into the logs.
  // IF WE ANSWERED 503 "try again" HERE: the frontend would retry forever against a permission error.
  if (status !== undefined && status >= 400 && status < 500 && status !== 429) {
    return AppError.internal("INTERNAL_SERVER_ERROR", "Something went wrong", {
      cause: err,
      logContext: { dependency: "s3", s3Status: status },
    });
  }

  // No status (network down, DNS, timeout), a 5xx, or 429 "slow down": S3 is struggling, and trying again later is
  // the right thing for the client to do.
  return AppError.serviceUnavailable("SERVICE_UNAVAILABLE", "Service temporarily unavailable. Please try again.", {
    cause: err,
    logContext: { dependency: "s3" },
  });
}

// Piece 3: the upload ticket

// Creates the "permission slip" a browser uses to upload ONE file straight to S3.
// `key` is the file's path inside the bucket and is chosen by our server, never by the client.
export async function createUploadTicket(key: string, contentType: string) {
  try {
    return await createPresignedPost(s3, {
      Bucket: env.STORAGE_BUCKET,
      Key: key, // the ONLY path this ticket is valid for. IF IT WERE MISSING: the uploader could choose any path, overwriting other files.

      // Fields the browser must send back as-is. Here we pin the file type that S3 will record.
      Fields: { "Content-Type": contentType },

      // S3 itself enforces these rules, even if the client is a hacked browser.
      Conditions: [
        // Between 1 byte and 5 MB. IF THIS RULE WERE MISSING: the ticket would accept a 5 GB file, and you'd pay for it.
        ["content-length-range", 1, MAX_IMAGE_BYTES],
        // The file type must exactly match what we approved. IF MISSING: the client could get a ticket for "image/png"
        // and upload an HTML page.
        ["eq", "$Content-Type", contentType],
      ],

      Expires: UPLOAD_TICKET_SECONDS,
    });
    // Returns { url, fields }. The browser sends a multipart form to `url` containing every entry of `fields` plus the file.
  } catch (err) {
    throw toStorageError(err);
  }
}

// Piece 4: delete

// Removes one file. Used when an admin deletes an image, or when a "confirmed" upload turns out not to be a real image.
// S3 answers "success" even if the file was already gone, which is what we want: deleting twice should not be an error.
export async function deleteObject(key: string): Promise<void> {
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: env.STORAGE_BUCKET, Key: key }));
  } catch (err) {
    throw toStorageError(err);
  }
}

// Step 5

// S3 reports "that file doesn't exist" in a couple of shapes depending on the call (NotFound for HEAD, NoSuchKey for GET)
// plus the 404 status. This helper recognises all of them in one place.
// IF WE CHECKED ONLY ONE SHAPE: a missing file would be treated as an S3 outage (a 503) instead of "nothing was uploaded".
function isNotFound(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e.name === "NotFound" || e.name === "NoSuchKey" || e.$metadata?.httpStatusCode === 404;
}

// "Does this file exist, and how big is it?" HEAD asks about a file WITHOUT downloading it, so it's cheap and fast.
// Returns undefined when the file isn't there, because "not there" is a normal answer here, not an error.
// The service layer decides what a missing file means (a 422 "nothing was uploaded yet").
export async function headObject(key: string): Promise<{ size: number; contentType: string | undefined } | undefined> {
  try {
    const result = await s3.send(new HeadObjectCommand({ Bucket: env.STORAGE_BUCKET, Key: key }));
    return { size: result.ContentLength ?? 0, contentType: result.ContentType };
  } catch (err) {
    if (isNotFound(err)) return undefined;
    throw toStorageError(err);
  }
}

// Reads ONLY the first few bytes of a file (default 12). Every real image format begins with a fixed "signature",/ so 12 bytes are enough to identify it.
// `Range: bytes=0-11` makes S3 send just those bytes. IF THE RANGE WERE MISSING: we'd download the whole 5 MB image just
// to look at its first dozen bytes, wasting time and bandwidth on every confirm.
export async function readFileStart(key: string, byteCount = 12): Promise<Uint8Array> {
  try {
    const result = await s3.send(
      new GetObjectCommand({ Bucket: env.STORAGE_BUCKET, Key: key, Range: `bytes=0-${byteCount - 1}` }),
    );
    // `Body` is a stream. transformToByteArray() reads it into a plain byte array we can inspect.
    // IF THE BODY IS MISSING: we return an empty array, which detectImageType treats as "not an image".
    return result.Body ? await result.Body.transformToByteArray() : new Uint8Array();
  } catch (err) {
    // Not-found is NOT handled here. The service calls headObject first, so a missing file never reaches this function.
    throw toStorageError(err);
  }
}

// Step 11

// Builds the address a browser uses to load an image: the CloudFront address plus the object key.
// Example: "https://dpqi1plxurwy5.cloudfront.net" + "products/7/abc.png"
//       -> "https://dpqi1plxurwy5.cloudfront.net/products/7/abc.png".
// The database stores only the object key, not this full address. IF THE FULL ADDRESS WERE STORED IN EACH ROW: moving to a
// different domain (a custom domain such as media.myshop.com) would need an UPDATE on every row. With only the key stored,
// you change one setting in .env.
// The key is not URL-encoded here because the API generates it from a product number, a UUID and a fixed extension, which
// contain only letters, digits, "-", "/" and ".".
export function publicUrl(objectKey: string): string {
  return `${env.MEDIA_PUBLIC_BASE_URL}/${objectKey}`;
}
