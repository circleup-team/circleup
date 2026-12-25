-- Chat attachments: photos and files sent inside a group chat.
-- Stored in MinIO as chat/<group_id>/<id>.<ext> and (for images) chat-thumbs/<group_id>/<id>.<ext>.
CREATE TABLE chat_attachments (
    id            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id      UUID         NOT NULL,
    uploaded_by   UUID         NOT NULL,
    kind          VARCHAR(16)  NOT NULL,
    file_name     VARCHAR(255) NOT NULL,
    content_type  VARCHAR(128) NOT NULL,
    size_bytes    BIGINT       NOT NULL,
    object_key    VARCHAR(512) NOT NULL UNIQUE,
    thumbnail_key VARCHAR(512),
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_chat_attachments_kind CHECK (kind IN ('IMAGE', 'FILE')),
    CONSTRAINT chk_chat_attachments_size_bytes CHECK (size_bytes > 0)
);

CREATE INDEX idx_chat_attachments_group ON chat_attachments (group_id, created_at DESC);
