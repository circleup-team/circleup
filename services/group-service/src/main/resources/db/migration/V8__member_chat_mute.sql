-- Per-member owner-controlled chat mute restrictions (#7).
ALTER TABLE group_members
    ADD COLUMN IF NOT EXISTS chat_muted_forever BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS chat_muted_until   TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS chat_muted_by      UUID;
