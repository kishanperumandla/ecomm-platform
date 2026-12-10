// The only image types the shop accepts. Written ONCE and reused by the schema, the database check, and the
// service. IF EACH PLACE KEPT ITS OWN LIST: someone adds "image/gif" in one and forgets the others.
export const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type ImageMimeType = (typeof ALLOWED_IMAGE_TYPES)[number];

// The file extension used in the storage path. `Record<ImageMimeType, string>` makes TypeScript force an entry for every
// allowed type, so adding one later and forgetting its extension is a compile error.
export const IMAGE_EXTENSIONS: Record<ImageMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

// "Do these bytes, starting at `offset`, equal this signature?"
// With `noUncheckedIndexedAccess` an out-of-range byte is `undefined`, which never equals a number, so a short file
// simply fails the match. IF WE DIDN'T HANDLE THAT: a 2-byte file could crash the check.
function hasBytes(bytes: Uint8Array, signature: number[], offset = 0): boolean {
  return signature.every((expected, i) => bytes[offset + i] === expected);
}

// Looks at the first bytes and says what the file REALLY is, ignoring the name and anything the client claimed.
// IF WE TRUSTED THE CLAIMED TYPE: someone could upload an HTML page or an executable labelled image/png, and your
// shop would serve it from your own domain.
export function detectImageType(bytes: Uint8Array): ImageMimeType | undefined {
  // JPEG: always starts with FF D8 FF.
  if (hasBytes(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  // PNG: the 8-byte signature 89 'P' 'N' 'G' 0D 0A 1A 0A.
  if (hasBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  // WebP: the letters "RIFF" at the start, 4 bytes of size, then the letters "WEBP" at position 8.
  if (hasBytes(bytes, [0x52, 0x49, 0x46, 0x46]) && hasBytes(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return undefined; // not one of our formats
}
