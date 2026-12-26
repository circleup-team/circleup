-- Google sign-in: stable Google account id (the "sub" claim of a verified Google ID token).
-- Nullable: password-only users have none. Unique so one Google account maps to one user.
ALTER TABLE users ADD COLUMN google_sub VARCHAR(64);

CREATE UNIQUE INDEX uk_users_google_sub ON users (google_sub) WHERE google_sub IS NOT NULL;
