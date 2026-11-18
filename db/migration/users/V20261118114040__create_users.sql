CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    first_name VARCHAR(100) NOT NULL,
    last_name VARCHAR(100) NOT NULL,
    email VARCHAR(100) NOT NULL,
    age INTEGER NOT NULL,
    role VARCHAR(20) NOT NULL DEFAULT 'customer',
    password_hashed VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Every constraint is NAMED on purpose: the API's error mapper picks the error code from the constraint name
    -- (pg reports it in err.constraint). An auto-generated name could change and silently break that mapping.
    CONSTRAINT users_email_key UNIQUE (email),
    -- zod lowercases emails; this stops other writers from creating "A@x.com" and "a@x.com" as two accounts.
    CONSTRAINT users_email_lowercase_check CHECK (email = lower(email)),
    -- Must match the zod rule exactly (1..149).
    CONSTRAINT users_age_check CHECK (age BETWEEN 1 AND 149),
    CONSTRAINT users_role_check CHECK (role IN ('customer', 'admin')),
    -- NOT NULL allows '' (empty string); these block blank names.
    CONSTRAINT users_first_name_check CHECK (char_length(trim(first_name)) > 0),
    CONSTRAINT users_last_name_check CHECK (char_length(trim(last_name)) > 0)
);
