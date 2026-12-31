-- One-time ("view once") photos and videos in chat.
-- Stores view-once flag on messages and slow-mode queue items, and tracks per-viewer opens so
-- recipients see "Opened" permanently while each recipient in a group gets their own single view.
ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS attachment_view_once BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS message_view_once_opens (
    message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id    UUID NOT NULL,
    opened_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (message_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_message_view_once_opens_user
    ON message_view_once_opens (user_id);

ALTER TABLE chat_slow_mode_queue
    ADD COLUMN IF NOT EXISTS attachment_view_once BOOLEAN NOT NULL DEFAULT FALSE;
