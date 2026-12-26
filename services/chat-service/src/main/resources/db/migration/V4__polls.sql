-- Poll messages and votes (FEATURE_POLLS).
ALTER TABLE messages DROP CONSTRAINT chk_messages_type;
ALTER TABLE messages DROP CONSTRAINT chk_messages_sender;
ALTER TABLE messages
    ADD CONSTRAINT chk_messages_type CHECK (type IN ('TEXT', 'SYSTEM', 'POLL'));
ALTER TABLE messages
    ADD CONSTRAINT chk_messages_sender CHECK ((type IN ('TEXT', 'POLL')) = (sender_id IS NOT NULL));

CREATE TABLE chat_polls (
    message_id     UUID         PRIMARY KEY REFERENCES messages (id) ON DELETE CASCADE,
    question       VARCHAR(280) NOT NULL,
    allow_multiple BOOLEAN      NOT NULL DEFAULT FALSE,
    is_closed      BOOLEAN      NOT NULL DEFAULT FALSE,
    created_by     UUID         NOT NULL,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE chat_poll_options (
    id         UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id UUID         NOT NULL REFERENCES chat_polls (message_id) ON DELETE CASCADE,
    label      VARCHAR(160) NOT NULL,
    position   INTEGER      NOT NULL,
    CONSTRAINT uk_chat_poll_options_pos UNIQUE (message_id, position)
);

CREATE INDEX idx_chat_poll_options_message ON chat_poll_options (message_id, position);

CREATE TABLE chat_poll_votes (
    message_id UUID        NOT NULL REFERENCES chat_polls (message_id) ON DELETE CASCADE,
    option_id  UUID        NOT NULL REFERENCES chat_poll_options (id) ON DELETE CASCADE,
    user_id    UUID        NOT NULL,
    voted_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (option_id, user_id)
);

CREATE INDEX idx_chat_poll_votes_message_user ON chat_poll_votes (message_id, user_id);
