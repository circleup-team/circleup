-- Store the original sanitized filename for photos, videos, and files placed in a folder.
ALTER TABLE media_items
    ADD COLUMN IF NOT EXISTS file_name VARCHAR(255);
