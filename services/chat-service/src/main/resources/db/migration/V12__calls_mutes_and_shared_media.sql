-- Calls between two people as messages of their own (FEATURE_CALL_MESSAGES): the sender is the caller and
-- reference_id the call in call-service.
ALTER TABLE messages
    ADD COLUMN call_video            BOOLEAN,
    ADD COLUMN call_outcome          VARCHAR(16),
    ADD COLUMN call_duration_seconds INTEGER;

ALTER TABLE messages DROP CONSTRAINT chk_messages_type;
ALTER TABLE messages
    ADD CONSTRAINT chk_messages_type CHECK (type IN (
        'TEXT', 'PHOTO', 'VOICE', 'FILE', 'POLL', 'EXPENSE', 'EVENT', 'LOCATION', 'PAYMENT', 'CALL', 'SYSTEM')),
    ADD CONSTRAINT chk_messages_call CHECK (
        (type = 'CALL') = (call_outcome IS NOT NULL)
        AND (type = 'CALL') = (call_video IS NOT NULL)
        AND (type = 'CALL') = (call_duration_seconds IS NOT NULL)
        AND (call_outcome IS NULL OR call_outcome IN ('ANSWERED', 'MISSED', 'DECLINED', 'CANCELLED'))
        AND (call_duration_seconds IS NULL OR call_duration_seconds >= 0)
    );

-- Who gets no notifications from a 1:1 chat (FEATURE_DIRECT_CHAT_MUTE).
CREATE TABLE direct_chat_mutes (
    conversation_id UUID        NOT NULL REFERENCES direct_conversations (conversation_id) ON DELETE CASCADE,
    user_id         UUID        NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (conversation_id, user_id)
);

-- The photos and files of a chat, newest first (FEATURE_SHARED_MEDIA).
CREATE INDEX idx_messages_shared
    ON messages (group_id, type, created_at DESC, id DESC)
    WHERE type IN ('PHOTO', 'FILE') AND deleted_at IS NULL;
