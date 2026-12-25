-- Cards: messages about something another service owns (a photo, an expense, an event ...).
-- body holds a short preview; reference_id is the ID in the owning service, which the card loads live.
ALTER TABLE messages ADD COLUMN reference_id UUID;

ALTER TABLE messages DROP CONSTRAINT chk_messages_type;
ALTER TABLE messages DROP CONSTRAINT chk_messages_sender;
ALTER TABLE messages
    ADD CONSTRAINT chk_messages_type CHECK (type IN (
        'TEXT', 'PHOTO', 'VOICE', 'FILE', 'POLL', 'EXPENSE', 'EVENT', 'LOCATION', 'PAYMENT', 'SYSTEM')),
    ADD CONSTRAINT chk_messages_sender CHECK ((type = 'SYSTEM') = (sender_id IS NULL)),
    -- A poll lives in chat_db under its own message ID, so it needs no reference.
    ADD CONSTRAINT chk_messages_reference CHECK ((type IN ('TEXT', 'POLL', 'SYSTEM')) = (reference_id IS NULL));

-- One card per thing and conversation: a service that retries PostCardMessage never posts twice.
CREATE UNIQUE INDEX uk_messages_reference
    ON messages (group_id, type, reference_id) WHERE reference_id IS NOT NULL;

-- One row per conversation. The ID of a GROUP conversation is the group's ID, and
-- messages.group_id holds the conversation ID for both types.
CREATE TABLE conversations (
    id         UUID        PRIMARY KEY,
    type       VARCHAR(16) NOT NULL DEFAULT 'GROUP',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_conversations_type CHECK (type IN ('GROUP', 'DIRECT'))
);

INSERT INTO conversations (id, created_at)
SELECT group_id, MIN(created_at) FROM messages GROUP BY group_id;

-- The first message of a group creates its row, whichever code path stores the message.
-- A DIRECT conversation must have its row before its first message.
CREATE FUNCTION ensure_group_conversation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO conversations (id) VALUES (NEW.group_id) ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_messages_conversation
    BEFORE INSERT ON messages
    FOR EACH ROW EXECUTE FUNCTION ensure_group_conversation();
