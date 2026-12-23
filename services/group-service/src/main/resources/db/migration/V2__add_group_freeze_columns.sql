-- Add admin freeze state columns to groups (FR-GRP-12)

ALTER TABLE groups
    ADD COLUMN frozen BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN frozen_at TIMESTAMPTZ,
    ADD COLUMN frozen_reason TEXT;

CREATE INDEX idx_groups_frozen ON groups (frozen) WHERE frozen = TRUE;
