-- Group profile photo path/URL (manageable only by group owner or admin).
ALTER TABLE groups
    ADD COLUMN IF NOT EXISTS avatar_url VARCHAR(512);
