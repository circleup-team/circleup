-- How a member keeps a group in their own list (FEATURE_GROUP_MUTE_ARCHIVE). Only they see it.
-- No row means neither muted nor archived. It goes when the member leaves or the group is deleted.
CREATE TABLE group_member_settings (
    group_id   UUID        NOT NULL,
    user_id    UUID        NOT NULL,
    muted      BOOLEAN     NOT NULL DEFAULT FALSE,
    archived   BOOLEAN     NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (group_id, user_id),
    FOREIGN KEY (group_id, user_id) REFERENCES group_members (group_id, user_id) ON DELETE CASCADE
);

CREATE INDEX idx_group_member_settings_user_id ON group_member_settings (user_id);
