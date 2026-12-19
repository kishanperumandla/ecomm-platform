import { env } from "../config/envSchema.js";

// A pretend S3 bucket that lives in the memory of the test process.
// Image tests replace the real file src/integrations/storage/storage.ts with this one (see vi.mock in image.test.ts), so a test
// can never reach AWS, needs no AWS keys, and runs without internet.
//
// This file exports the same function names as the real storage.ts. The image service imports those names, so it works with
// either file without knowing the difference.

// The pretend bucket: the key of each stored file (for example "products/1/abc.jpg") and what is stored under it.
export const fakeBucket = new Map<string, { bytes: Uint8Array; contentType: string }>();

// Used by a test to act like the browser: put a file into the bucket after the API gave out an upload ticket.
export function putFakeFile(key: string, bytes: Uint8Array, contentType: string): void {
  fakeBucket.set(key, { bytes, contentType });
}

// The real file also exports this number, and the app code that imports it must still find it.
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// The real function asks AWS for a signed upload form. The fake returns a form of the same shape ({ url, fields }) without signing.
export async function createUploadTicket(key: string, contentType: string) {
  return { url: "https://fake-bucket.example.test", fields: { key, "Content-Type": contentType } };
}

// The real function asks S3 about the file. The fake returns the size and type, or undefined when the file is not in the bucket.
export async function headObject(key: string) {
  const file = fakeBucket.get(key);
  if (!file) return undefined;
  return { size: file.bytes.length, contentType: file.contentType };
}

// The real function reads the first bytes of the file from S3.
export async function readFileStart(key: string, byteCount = 12): Promise<Uint8Array> {
  const file = fakeBucket.get(key);
  return file ? file.bytes.slice(0, byteCount) : new Uint8Array();
}

export async function deleteObject(key: string): Promise<void> {
  fakeBucket.delete(key);
}

// The same rule as the real one, so the URLs in the answers look like the real ones.
export function publicUrl(objectKey: string): string {
  return `${env.MEDIA_PUBLIC_BASE_URL}/${objectKey}`;
}
