-- One-time ("view once") photos and videos in chat.
-- Enforces per-viewer single read atomically inside media-service and disables previews/thumbnails.
ALTER TABLE chat_attachments
    ADD COLUMN IF NOT EXISTS view_once BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS chat_attachment_views (
    attachment_id UUID NOT NULL REFERENCES chat_attachments(id) ON DELETE CASCADE,
    user_id       UUID NOT NULL,
    opened_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (attachment_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_chat_attachment_views_user ON chat_attachment_views (user_id);
