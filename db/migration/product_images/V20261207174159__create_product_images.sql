CREATE TABLE product_images (
    -- Same id style as your other tables.
    id SERIAL PRIMARY KEY,

    -- Which product this image belongs to.
    -- REFERENCES products(id): Postgres rejects a row whose product_id does not exist in products.
    --   IF OMITTED: you could insert an image for product 9999 that does not exist, and nothing would complain.
    -- ON DELETE CASCADE: if a product row is ever hard-deleted (DELETE FROM products), its image rows are deleted too.
    --   IF OMITTED: that DELETE would fail while image rows still point at the product.
    --   Your API soft-deletes (is_available = FALSE), so this only matters for manual cleanup in psql.
    product_id INT NOT NULL REFERENCES products(id) ON DELETE CASCADE,

    -- The S3 object key, e.g. products/12/3f2a....png. The API generates it; the client never chooses it.
    object_key VARCHAR(255) NOT NULL,

    -- The type the client declared when it asked for the upload ticket. Limited to the three types the API allows.
    content_type VARCHAR(20) NOT NULL,

    -- The real size in bytes. It is NULL while status is 'pending', because the upload has not happened yet and the
    -- API does not know the size. The confirm step fills it from S3's HeadObject answer.
    size_bytes INT,

    -- Display order on the product page (0 = first). Set by the API.
    position INT NOT NULL DEFAULT 0,

    -- 'pending' = the API gave out an upload ticket, but the file is not yet confirmed.
    -- 'ready'   = the confirm request found the file in S3 and its first bytes matched an allowed image type.
    -- Product responses only list 'ready' rows.
    status VARCHAR(10) NOT NULL DEFAULT 'pending',

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Named constraints, so the API can map each one to a specific error code (the same approach as in create_products).
    -- UNIQUE: two rows can never point at the same S3 object.
    --   IF OMITTED: a bug could make two rows share one file, and deleting one row's file would break the other.
    -- A UNIQUE constraint also creates an index on object_key, which makes lookups by key fast.
    CONSTRAINT product_images_object_key_key UNIQUE (object_key),

    -- Database-level copy of the API's allowed types. IF OMITTED: a bug or a manual INSERT could store 'image/svg+xml'.
    CONSTRAINT product_images_content_type_check CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),

    -- Same 5 MB limit as MAX_IMAGE_BYTES in storage.ts (5 * 1024 * 1024 = 5242880).
    -- A NULL size passes this check, because a CHECK only fails when its condition is false, not when it is NULL.
    CONSTRAINT product_images_size_bytes_check CHECK (size_bytes BETWEEN 1 AND 5242880),

    CONSTRAINT product_images_status_check CHECK (status IN ('pending', 'ready')),

    -- A 'ready' row must have a size. This stops a bug that marks a row ready without recording its size.
    CONSTRAINT product_images_ready_has_size_check CHECK (status = 'pending' OR size_bytes IS NOT NULL)
);

-- Postgres does NOT automatically index a foreign key column. Every product page loads
-- "all images of product X" (WHERE product_id = X ORDER BY position).
-- IF OMITTED: Postgres reads the whole table for each of those queries, which gets slower as rows are added.
CREATE INDEX product_images_product_id_idx ON product_images (product_id, position);

-- Keeps updated_at current on every UPDATE, using the set_updated_at() function from your shared migration.
CREATE TRIGGER product_images_set_updated_at
    BEFORE UPDATE ON product_images
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();