-- Photo and file messages in group chat (FEATURE_CHAT_PHOTOS, FEATURE_CHAT_FILES).
-- Attachment bytes live in media-service (MinIO); chat_db stores only the metadata reference.
ALTER TABLE messages DROP CONSTRAINT chk_messages_type;
ALTER TABLE messages DROP CONSTRAINT chk_messages_sender;
ALTER TABLE messages DROP CONSTRAINT chk_messages_body;

ALTER TABLE messages
    ADD COLUMN attachment_id           UUID,
    ADD COLUMN attachment_file_name    VARCHAR(255),
    ADD COLUMN attachment_content_type VARCHAR(128),
    ADD COLUMN attachment_size_bytes   BIGINT;

ALTER TABLE messages
    ADD CONSTRAINT chk_messages_type CHECK (type IN ('TEXT', 'SYSTEM', 'IMAGE', 'FILE')),
    ADD CONSTRAINT chk_messages_sender CHECK ((type = 'SYSTEM') = (sender_id IS NULL)),
    ADD CONSTRAINT chk_messages_body CHECK (deleted_at IS NOT NULL OR body IS NOT NULL OR attachment_id IS NOT NULL),
    ADD CONSTRAINT chk_messages_attachment CHECK (
        deleted_at IS NOT NULL
        OR (type IN ('IMAGE', 'FILE') AND attachment_id IS NOT NULL)
        OR (type IN ('TEXT', 'SYSTEM') AND attachment_id IS NULL)
    );
