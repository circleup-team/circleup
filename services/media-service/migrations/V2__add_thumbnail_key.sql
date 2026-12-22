-- Add thumbnail_key column to store the 300 px thumbnail path in MinIO (Task B-06).
ALTER TABLE media_items
    ADD COLUMN IF NOT EXISTS thumbnail_key VARCHAR(512);
