-- An order is the checkout; the products bought live in order_items.
CREATE TABLE orders (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL,
    -- Computed by the server from order_items, never sent by the client.
    total_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
    status VARCHAR(30) NOT NULL DEFAULT 'pending',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- RESTRICT: a user who has orders cannot be deleted (raises 23503).
    CONSTRAINT orders_user_id_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
    CONSTRAINT orders_total_price_check CHECK (total_price >= 0),
    CONSTRAINT orders_status_check CHECK (status IN ('pending', 'paid', 'shipped', 'delivered', 'cancelled'))
);

-- Postgres does NOT index foreign key columns automatically. This serves "my orders" lookups.
CREATE INDEX idx_orders_user_id ON orders (user_id);
