-- Per-group owner-managed permissions and moderation rules (#1-#5, #10, #13).
-- New groups default to OWNER_ONLY for chat, editing group info, and invites.
CREATE TABLE group_permissions (
    group_id            UUID        PRIMARY KEY REFERENCES groups (id) ON DELETE CASCADE,
    send_messages_mode  VARCHAR(32) NOT NULL DEFAULT 'OWNER_ONLY',
    edit_info_mode      VARCHAR(32) NOT NULL DEFAULT 'OWNER_ONLY',
    invite_members_mode VARCHAR(32) NOT NULL DEFAULT 'OWNER_ONLY',
    approve_new_members BOOLEAN     NOT NULL DEFAULT FALSE,
    allow_member_media  BOOLEAN     NOT NULL DEFAULT TRUE,
    allow_member_files  BOOLEAN     NOT NULL DEFAULT TRUE,
    allow_member_voice  BOOLEAN     NOT NULL DEFAULT TRUE,
    allow_member_polls  BOOLEAN     NOT NULL DEFAULT TRUE,
    slow_mode_seconds   INTEGER     NOT NULL DEFAULT 0,
    updated_by          UUID,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_gp_send_messages_mode CHECK (send_messages_mode IN ('EVERYONE', 'OWNER_ONLY')),
    CONSTRAINT chk_gp_edit_info_mode CHECK (edit_info_mode IN ('EVERYONE', 'OWNER_ONLY')),
    CONSTRAINT chk_gp_invite_members_mode CHECK (invite_members_mode IN ('EVERYONE', 'OWNER_ONLY')),
    CONSTRAINT chk_gp_slow_mode_seconds CHECK (slow_mode_seconds IN (0, 5, 15, 30, 60, 300))
);

INSERT INTO group_permissions (group_id)
SELECT id FROM groups
ON CONFLICT (group_id) DO NOTHING;
