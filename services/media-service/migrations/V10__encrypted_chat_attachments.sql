-- End-to-end encrypted chat attachment support (ciphertext blobs stored in MinIO).
ALTER TABLE chat_attachments
    ADD COLUMN IF NOT EXISTS encrypted BOOLEAN NOT NULL DEFAULT FALSE;
