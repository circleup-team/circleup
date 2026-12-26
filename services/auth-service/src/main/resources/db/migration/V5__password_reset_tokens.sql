-- "Forgot password": one row per e-mailed reset link. Only the SHA-256 hash of the token is kept.
CREATE TABLE password_reset_tokens (
    id         UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_hash VARCHAR(128) NOT NULL,
    expires_at TIMESTAMPTZ  NOT NULL,
    used_at    TIMESTAMPTZ,
    created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT uk_password_reset_tokens_token_hash UNIQUE (token_hash)
);

CREATE INDEX idx_password_reset_tokens_user_id ON password_reset_tokens (user_id);

-- Accounts made by "Continue with Google" hold a random password nobody knows. The reset e-mail
-- must tell those people apart from people who chose a password and linked Google later.
ALTER TABLE users ADD COLUMN has_password BOOLEAN NOT NULL DEFAULT TRUE;

-- Linking Google to an existing account sets tokens_valid_after; signing up with Google does not.
UPDATE users
   SET has_password = FALSE
 WHERE google_sub IS NOT NULL AND tokens_valid_after IS NULL;
