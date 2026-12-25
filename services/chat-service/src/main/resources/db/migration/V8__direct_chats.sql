CREATE TABLE direct_conversations (
    conversation_id UUID PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
    user_low        UUID NOT NULL,
    user_high       UUID NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL,
    CONSTRAINT chk_direct_pair_order CHECK (user_low < user_high),
    CONSTRAINT uk_direct_pair UNIQUE (user_low, user_high)
);

CREATE INDEX idx_direct_user_low ON direct_conversations (user_low);
CREATE INDEX idx_direct_user_high ON direct_conversations (user_high);

ALTER TABLE rules
    ADD COLUMN direct_messages_enabled BOOLEAN;

UPDATE rules
SET direct_messages_enabled = TRUE
WHERE scope = 'GLOBAL' AND direct_messages_enabled IS NULL;

ALTER TABLE rules
    DROP CONSTRAINT chk_rules_global_complete,
    ADD CONSTRAINT chk_rules_global_complete CHECK (
        scope <> 'GLOBAL' OR (
            chat_enabled IS NOT NULL
            AND max_message_length IS NOT NULL
            AND max_messages_per_minute IS NOT NULL
            AND direct_messages_enabled IS NOT NULL
        )
    );
