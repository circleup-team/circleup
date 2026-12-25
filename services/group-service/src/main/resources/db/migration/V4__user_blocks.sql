-- Silent per-user block list (PR #2 / FEATURE_USER_BLOCKS). A blocked user is never notified
-- and cannot query who blocked them.
CREATE TABLE user_blocks (
    blocker_id UUID        NOT NULL,
    blocked_id UUID        NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (blocker_id, blocked_id),
    CONSTRAINT chk_user_blocks_not_self CHECK (blocker_id <> blocked_id)
);

CREATE INDEX idx_user_blocks_blocked_id ON user_blocks (blocked_id);
