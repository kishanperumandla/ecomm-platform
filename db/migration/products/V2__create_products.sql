CREATE TABLE products (
    id SERIAL PRIMARY KEY,
    product_name VARCHAR(100) NOT NULL,
    product_description VARCHAR(300),
    price NUMERIC(10, 2) NOT NULL,
    stock_quantity INT DEFAULT 0  
);