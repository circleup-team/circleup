-- Who hides when they are online and when they were last seen. Everyone not listed shows it.
CREATE TABLE last_seen_hidden (
    user_id    UUID        PRIMARY KEY,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
