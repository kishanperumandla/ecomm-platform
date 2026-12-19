import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import app from "../../app.js";
import { pool } from "../../db.js";
import { resetDatabase } from "../../test/database.js";
import { cookieFor, createProduct, createUser, type TestUser } from "../../test/factories.js";
import { fakeBucket, putFakeFile } from "../../test/fakeStorage.js";

// Replace the real storage file (the one that talks to AWS S3) with the pretend bucket from src/test/fakeStorage.ts.
// vi.mock is moved by Vitest to the top of the file, so the replacement is in place before `app` is imported. From then on,
// every file that imports storage.js gets the fake. The real S3 client is never created.
vi.mock("../../integrations/storage/storage.js", () => import("../../test/fakeStorage.js"));

// The first bytes of real image files. The app does not trust the type the client declares: it reads these first bytes
// ("magic bytes") and compares them with the declared type.
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const TEXT_BYTES = new TextEncoder().encode("this is not an image");

// RATE LIMIT: the three image routes share imageUploadLimiter, 30 requests per 15 minutes for the whole test file. A request
// that was refused before the limiter (401, 403) is not counted. The tests below send 25 counted requests. If you add tests,
// count them: the 31st would answer 429 RATE_LIMITED.
describe("product images", () => {
  let admin: TestUser;
  let customer: TestUser;
  let productId: number;

  beforeEach(async () => {
    await resetDatabase();
    // The pretend bucket must be empty at the start of every test, like the database.
    fakeBucket.clear();
    admin = await createUser("admin@example.test", "admin");
    customer = await createUser("customer@example.test");
    productId = await createProduct({ name: "Shoe", price: 10, stock: 5 });
  });

  // Step 1 of an upload: ask the API for an upload ticket. Returns the whole response.
  function askForTicket(forProductId: number, contentType: string) {
    return request(app)
      .post(`/api/v1/products/${forProductId}/images/upload-url`)
      .set("Cookie", cookieFor(admin))
      .send({ contentType });
  }

  // Step 3 of an upload: tell the API that the file is uploaded.
  function confirm(forProductId: number, imageId: number) {
    return request(app)
      .post(`/api/v1/products/${forProductId}/images/${imageId}/confirm`)
      .set("Cookie", cookieFor(admin));
  }

  // Steps 1 to 3 in a row, for tests that only need a finished image. Returns the image id and its object key.
  async function uploadImage(forProductId: number, bytes: Uint8Array, contentType: string) {
    const ticket = await askForTicket(forProductId, contentType);
    const key = ticket.body.upload.fields.key as string;
    // Step 2: the browser sends the file straight to S3. Here the test puts it into the pretend bucket.
    putFakeFile(key, bytes, contentType);
    const confirmed = await confirm(forProductId, ticket.body.imageId);
    return { imageId: ticket.body.imageId as number, key, confirmed };
  }

  async function readImageRow(imageId: number) {
    const result = await pool.query("SELECT * FROM product_images WHERE id = $1", [imageId]);
    return result.rows[0];
  }

  // ASKING FOR AN UPLOAD TICKET

  it("gives an upload ticket and saves a pending image", async () => {
    const response = await askForTicket(productId, "image/jpeg");

    expect(response.status).toBe(201);
    const key = response.body.upload.fields.key as string;
    // The key is chosen by the server, inside the folder of this product. The client cannot choose where the file goes.
    expect(key.startsWith(`products/${productId}/`)).toBe(true);
    expect(key.endsWith(".jpg")).toBe(true);
    const row = await readImageRow(response.body.imageId);
    expect(row.status).toBe("pending");
    expect(row.object_key).toBe(key);
  });

  it("answers 400 for a file type that is not allowed", async () => {
    const response = await askForTicket(productId, "image/gif");

    expect(response.status).toBe(400);
    const count = await pool.query("SELECT COUNT(*)::int AS total FROM product_images");
    expect(count.rows[0].total).toBe(0);
  });

  it("answers 404 PRODUCT_NOT_FOUND for a product that does not exist", async () => {
    const response = await askForTicket(99999, "image/png");

    expect(response.status).toBe(404);
    expect(response.body.code).toBe("PRODUCT_NOT_FOUND");
  });

  it("answers 409 IMAGE_LIMIT_REACHED when the product already has 8 images", async () => {
    // Eight finished images, inserted with SQL, so the test does not spend 16 rate limited requests on them.
    for (let position = 0; position < 8; position++) {
      await pool.query(
        `INSERT INTO product_images (product_id, object_key, content_type, size_bytes, position, status)
         VALUES ($1, $2, 'image/jpeg', 100, $3, 'ready')`,
        [productId, `products/${productId}/seed-${position}.jpg`, position],
      );
    }

    const response = await askForTicket(productId, "image/jpeg");

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("IMAGE_LIMIT_REACHED");
  });

  // CONFIRMING AN UPLOAD

  it("confirms an uploaded JPEG and then shows it on the public product", async () => {
    const { imageId, key, confirmed } = await uploadImage(productId, JPEG_BYTES, "image/jpeg");

    expect(confirmed.status).toBe(200);
    expect(confirmed.body.image).toEqual({
      id: imageId,
      url: `https://media.example.test/${key}`,
      position: 0,
      contentType: "image/jpeg",
    });
    const row = await readImageRow(imageId);
    expect(row.status).toBe("ready");
    expect(row.size_bytes).toBe(JPEG_BYTES.length);

    // The public route needs no cookie and now lists the image.
    const product = await request(app).get(`/api/v1/products/${productId}`);
    expect(product.body.product.images).toHaveLength(1);
    expect(product.body.product.images[0].url).toBe(`https://media.example.test/${key}`);
  });

  it("answers 422 IMAGE_NOT_UPLOADED when the file is not in the bucket yet", async () => {
    const ticket = await askForTicket(productId, "image/jpeg");

    const response = await confirm(productId, ticket.body.imageId);

    expect(response.status).toBe(422);
    expect(response.body.code).toBe("IMAGE_NOT_UPLOADED");
    expect((await readImageRow(ticket.body.imageId)).status).toBe("pending");
  });

  it.each([
    { name: "a text file", bytes: TEXT_BYTES },
    { name: "a PNG file that was declared as JPEG", bytes: PNG_BYTES },
  ])("answers 422 IMAGE_INVALID for $name, and removes the file and the row", async ({ bytes }) => {
    const { imageId, key, confirmed } = await uploadImage(productId, bytes, "image/jpeg");

    expect(confirmed.status).toBe(422);
    expect(confirmed.body.code).toBe("IMAGE_INVALID");
    // A rejected file must not stay in the bucket, and its row must not stay in the table.
    expect(fakeBucket.has(key)).toBe(false);
    expect(await readImageRow(imageId)).toBeUndefined();
  });

  it("answers 200 with the same image when it is confirmed a second time", async () => {
    const { imageId, key, confirmed } = await uploadImage(productId, JPEG_BYTES, "image/jpeg");

    const again = await confirm(productId, imageId);

    expect(confirmed.status).toBe(200);
    expect(again.status).toBe(200);
    expect(again.body.image.url).toBe(`https://media.example.test/${key}`);
    expect(again.body.image.position).toBe(0);
  });

  it("gives the second image position 1", async () => {
    await uploadImage(productId, JPEG_BYTES, "image/jpeg");

    const second = await uploadImage(productId, PNG_BYTES, "image/png");

    expect(second.confirmed.status).toBe(200);
    expect(second.confirmed.body.image.position).toBe(1);
  });

  it("answers 404 PRODUCT_IMAGE_NOT_FOUND when the image belongs to another product", async () => {
    const otherProductId = await createProduct({ name: "Hat", price: 5, stock: 5 });
    const ticket = await askForTicket(productId, "image/jpeg");

    // The image id is right, but it is asked through the other product's URL.
    const response = await confirm(otherProductId, ticket.body.imageId);

    expect(response.status).toBe(404);
    expect(response.body.code).toBe("PRODUCT_IMAGE_NOT_FOUND");
  });

  // DELETING AN IMAGE

  it("deletes the row and the file, and the product shows no image any more", async () => {
    const { imageId, key } = await uploadImage(productId, JPEG_BYTES, "image/jpeg");
    expect(fakeBucket.has(key)).toBe(true);

    const response = await request(app)
      .delete(`/api/v1/products/${productId}/images/${imageId}`)
      .set("Cookie", cookieFor(admin));

    expect(response.status).toBe(204);
    expect(await readImageRow(imageId)).toBeUndefined();
    expect(fakeBucket.has(key)).toBe(false);
    const product = await request(app).get(`/api/v1/products/${productId}`);
    expect(product.body.product.images).toEqual([]);
  });

  it("answers 404 PRODUCT_IMAGE_NOT_FOUND when deleting an image that does not exist", async () => {
    const response = await request(app)
      .delete(`/api/v1/products/${productId}/images/99999`)
      .set("Cookie", cookieFor(admin));

    expect(response.status).toBe(404);
    expect(response.body.code).toBe("PRODUCT_IMAGE_NOT_FOUND");
  });

  // WHO MAY DO IT

  it("refuses a customer on all three image routes, and changes nothing", async () => {
    const cookie = cookieFor(customer);

    const ticket = await request(app)
      .post(`/api/v1/products/${productId}/images/upload-url`)
      .set("Cookie", cookie)
      .send({ contentType: "image/jpeg" });
    const confirmAttempt = await request(app)
      .post(`/api/v1/products/${productId}/images/1/confirm`)
      .set("Cookie", cookie);
    const deleteAttempt = await request(app).delete(`/api/v1/products/${productId}/images/1`).set("Cookie", cookie);

    expect(ticket.status).toBe(403);
    expect(confirmAttempt.status).toBe(403);
    expect(deleteAttempt.status).toBe(403);
    const count = await pool.query("SELECT COUNT(*)::int AS total FROM product_images");
    expect(count.rows[0].total).toBe(0);
  });
});
