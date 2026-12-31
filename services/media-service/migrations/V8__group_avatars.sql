-- Group profile photos: one per group, stored in MinIO as avatars/groups/<group_id>/<id>.jpg.
-- A new photo gets a new id, so its address can be cached cleanly by members.
CREATE TABLE IF NOT EXISTS group_avatars (
    group_id   UUID        PRIMARY KEY,
    id         UUID        NOT NULL,
    size_bytes BIGINT      NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_group_avatars_size_bytes CHECK (size_bytes > 0)
);
