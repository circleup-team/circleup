-- Group bans (#9) and owner join-approval requests (#4).
CREATE TABLE group_bans (
    group_id   UUID         NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
    user_id    UUID         NOT NULL,
    banned_by  UUID         NOT NULL,
    reason     VARCHAR(500),
    created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    PRIMARY KEY (group_id, user_id)
);

CREATE INDEX idx_group_bans_user_id ON group_bans (user_id);

CREATE TABLE group_join_requests (
    id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id    UUID        NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
    user_id     UUID        NOT NULL,
    invite_id   UUID        REFERENCES invites (id) ON DELETE SET NULL,
    status      VARCHAR(32) NOT NULL DEFAULT 'PENDING',
    reviewed_by UUID,
    reviewed_at TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_gjr_status CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED'))
);

CREATE UNIQUE INDEX uq_gjr_pending_group_user
    ON group_join_requests (group_id, user_id)
    WHERE status = 'PENDING';

CREATE INDEX idx_gjr_group_status ON group_join_requests (group_id, status, created_at);
