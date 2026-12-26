-- Photo and file attachment metadata on group chat messages (FEATURE_CHAT_PHOTOS, FEATURE_CHAT_FILES).
-- Builds on V6__message_cards_and_conversations.sql without altering chk_messages_type,
-- chk_messages_sender, chk_messages_reference, or the conversations trigger.
-- Attachment bytes live in media-service (MinIO); chat_db stores only the metadata reference.
ALTER TABLE messages DROP CONSTRAINT chk_messages_body;

ALTER TABLE messages
    ADD COLUMN attachment_id           UUID,
    ADD COLUMN attachment_file_name    VARCHAR(255),
    ADD COLUMN attachment_content_type VARCHAR(128),
    ADD COLUMN attachment_size_bytes   BIGINT;

ALTER TABLE messages
    ADD CONSTRAINT chk_messages_body CHECK (
        deleted_at IS NOT NULL OR body IS NOT NULL OR attachment_id IS NOT NULL
    ),
    ADD CONSTRAINT chk_messages_attachment CHECK (
        deleted_at IS NOT NULL
        OR attachment_id IS NULL
        OR type IN ('PHOTO', 'FILE')
    );
