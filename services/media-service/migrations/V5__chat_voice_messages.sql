-- Voice messages (FEATURE_VOICE_MESSAGES): recorded audio is a third kind of chat attachment.
ALTER TABLE chat_attachments DROP CONSTRAINT chk_chat_attachments_kind;
ALTER TABLE chat_attachments
    ADD CONSTRAINT chk_chat_attachments_kind CHECK (kind IN ('IMAGE', 'FILE', 'VOICE'));
