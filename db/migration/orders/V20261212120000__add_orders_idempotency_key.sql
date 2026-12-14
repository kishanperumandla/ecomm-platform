-- Idempotency key for POST /orders.
-- The client sends a unique value (for example a UUID) in the Idempotency-Key header. If the same user sends the same key
-- again (a double click, a network retry), the API returns the order that was already created instead of creating a second one.

-- NULL for orders placed without a key. Every order that existed before this migration gets NULL.
ALTER TABLE orders ADD COLUMN idempotency_key VARCHAR(100);

-- A key is 1 to 100 characters. The API validates the same rule first; this is the database safety net.
ALTER TABLE orders
    ADD CONSTRAINT orders_idempotency_key_check CHECK (char_length(idempotency_key) BETWEEN 1 AND 100);

-- The same user cannot use the same key twice. It is per user, so two different users may use the same key text.
-- Postgres treats NULLs as different from each other in a UNIQUE constraint, so any number of orders without a key is allowed.
-- This is also what makes two simultaneous requests with the same key safe: the second INSERT fails with 23505 on this constraint,
-- and the API maps that to IDEMPOTENCY_KEY_IN_USE (see pgErrors.ts).
-- The constraint also creates an index on (user_id, idempotency_key), which the "find the order for this key" query uses.
ALTER TABLE orders
    ADD CONSTRAINT orders_user_id_idempotency_key_key UNIQUE (user_id, idempotency_key);
