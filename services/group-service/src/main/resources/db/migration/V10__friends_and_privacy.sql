-- Friends, friend requests and who may contact whom (FEATURE_FRIENDS). Blocks stay in user_blocks (V4).

-- Without a receiver the address belongs to nobody the sender may ask. The sender sees the same either way,
-- so a request never tells whether an account exists.
CREATE TABLE friend_requests (
    id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    sender_id    UUID         NOT NULL,
    receiver_id  UUID,
    -- What the sender typed; NULL when they picked a person instead.
    contact      VARCHAR(255),
    status       VARCHAR(16)  NOT NULL DEFAULT 'PENDING',
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    responded_at TIMESTAMPTZ,
    CONSTRAINT chk_friend_requests_status CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED')),
    CONSTRAINT chk_friend_requests_not_self CHECK (receiver_id IS NULL OR receiver_id <> sender_id),
    CONSTRAINT chk_friend_requests_to_someone CHECK (receiver_id IS NOT NULL OR contact IS NOT NULL)
);

-- One open request between two people, whoever sent it.
CREATE UNIQUE INDEX uk_friend_requests_open_pair
    ON friend_requests (LEAST(sender_id, receiver_id), GREATEST(sender_id, receiver_id))
    WHERE status = 'PENDING' AND receiver_id IS NOT NULL;
CREATE UNIQUE INDEX uk_friend_requests_open_contact
    ON friend_requests (sender_id, contact)
    WHERE status = 'PENDING' AND contact IS NOT NULL;
CREATE INDEX idx_friend_requests_receiver ON friend_requests (receiver_id, created_at DESC) WHERE status = 'PENDING';
CREATE INDEX idx_friend_requests_sender ON friend_requests (sender_id, created_at DESC) WHERE status = 'PENDING';

CREATE TABLE friendships (
    user_a     UUID        NOT NULL,
    user_b     UUID        NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_a, user_b),
    CONSTRAINT chk_friendships_order CHECK (user_a < user_b)
);
CREATE INDEX idx_friendships_user_b ON friendships (user_b);

-- No row: FRIENDS_AND_GROUPS for both.
CREATE TABLE privacy_settings (
    user_id     UUID        PRIMARY KEY,
    dm_policy   VARCHAR(32) NOT NULL DEFAULT 'FRIENDS_AND_GROUPS',
    call_policy VARCHAR(32) NOT NULL DEFAULT 'FRIENDS_AND_GROUPS',
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_privacy_dm_policy CHECK (dm_policy IN ('EVERYONE', 'FRIENDS_AND_GROUPS', 'FRIENDS_ONLY')),
    CONSTRAINT chk_privacy_call_policy CHECK (call_policy IN ('EVERYONE', 'FRIENDS_AND_GROUPS', 'FRIENDS_ONLY'))
);

-- Who finished or skipped the steps after sign-up.
CREATE TABLE user_onboarding (
    user_id      UUID        PRIMARY KEY,
    completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
