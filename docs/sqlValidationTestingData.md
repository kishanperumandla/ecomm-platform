-- 23505: insert this twice
INSERT INTO users (first_name,last_name,email,age,password_hashed) VALUES ('A','B','a@x.com',30,'x');

-- 23514: age out of range (expect users_age_check)
INSERT INTO users (first_name,last_name,email,age,password_hashed) VALUES ('A','B','b@x.com',0,'x');

-- 23514: uppercase email (expect users_email_lowercase_check)
INSERT INTO users (first_name,last_name,email,age,password_hashed) VALUES ('A','B','C@x.com',30,'x');

-- 23502: null in a NOT NULL column
INSERT INTO users (first_name,last_name,email,age,password_hashed) VALUES (NULL,'B','d@x.com',30,'x');

-- 23503: order for a user that doesn't exist (expect orders_user_id_fkey)
INSERT INTO orders (user_id) VALUES (99999);

-- 22P02: bad id text
SELECT \* FROM orders WHERE id = 'abc';

-- 22003: id too large for INT
SELECT \* FROM orders WHERE id = 99999999999;

-- 22001: text too long (150 characters)
INSERT INTO products (product_name, price) VALUES (repeat('x',150), 1);

-- 23514: negative stock (create a product first, then run this)
INSERT INTO products (product_name, price, stock_quantity) VALUES ('Pen', 1, 5);
UPDATE products SET stock_quantity = -1 WHERE product_name = 'Pen';

-- 23503 on DELETE: create a user, a product and an order with one order_items row,
-- then delete that product (expect order_items_product_id_fkey)

-- 42P01
SELECT \* FROM nonexistent;
