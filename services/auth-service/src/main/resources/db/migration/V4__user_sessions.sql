-- One row per sign-in, so a user can see where they are signed in and sign a device out.
-- A session is active while it has a refresh token that is neither revoked nor expired, so every
-- place that revokes tokens (sign out, password change, blocking) ends the sessions with them.

CREATE TABLE user_sessions (
    id           UUID        PRIMARY KEY,
    user_id      UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    user_agent   VARCHAR(400),
    created_at   TIMESTAMPTZ NOT NULL,
    last_used_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX idx_user_sessions_user_id ON user_sessions (user_id);

ALTER TABLE refresh_tokens
    ADD COLUMN session_id UUID REFERENCES user_sessions (id) ON DELETE CASCADE;

CREATE INDEX idx_refresh_tokens_session_id ON refresh_tokens (session_id);

-- Everyone who is signed in now stays signed in, on a device we know nothing about.
INSERT INTO user_sessions (id, user_id, user_agent, created_at, last_used_at)
SELECT id, user_id, NULL, created_at, created_at
  FROM refresh_tokens
 WHERE revoked_at IS NULL AND expires_at > NOW();

UPDATE refresh_tokens
   SET session_id = id
 WHERE revoked_at IS NULL AND expires_at > NOW();
