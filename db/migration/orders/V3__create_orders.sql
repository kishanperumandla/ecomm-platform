CREATE TABLE orders (
    id SERIAL PRIMARY KEY,
    product_id INT REFERENCES products(id),
    user_id INT REFERENCES users(id),
    total_price NUMERIC(10, 2) NOT NULL DEFAULT 0
);