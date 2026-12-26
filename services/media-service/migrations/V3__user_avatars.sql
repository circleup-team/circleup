-- Profile photos: one per user, stored in MinIO as avatars/<user_id>/<id>.jpg.
-- A new photo gets a new id, so its address can be cached for good.
CREATE TABLE user_avatars (
    user_id    UUID        PRIMARY KEY,
    id         UUID        NOT NULL,
    size_bytes BIGINT      NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_user_avatars_size_bytes CHECK (size_bytes > 0)
);
