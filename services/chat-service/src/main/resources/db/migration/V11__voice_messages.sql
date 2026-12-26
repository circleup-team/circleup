-- Voice messages (FEATURE_VOICE_MESSAGES): the recording is an attachment in media-service, its length is kept here.
ALTER TABLE messages ADD COLUMN attachment_duration_ms INTEGER;

ALTER TABLE messages DROP CONSTRAINT chk_messages_attachment;
ALTER TABLE messages
    ADD CONSTRAINT chk_messages_attachment CHECK (
        deleted_at IS NOT NULL
        OR attachment_id IS NULL
        OR type IN ('PHOTO', 'FILE', 'VOICE')
    ),
    ADD CONSTRAINT chk_messages_voice_duration CHECK (
        deleted_at IS NOT NULL
        OR attachment_id IS NULL
        OR (type = 'VOICE' AND attachment_duration_ms IS NOT NULL AND attachment_duration_ms BETWEEN 1 AND 300000)
        OR (type <> 'VOICE' AND attachment_duration_ms IS NULL)
    );
