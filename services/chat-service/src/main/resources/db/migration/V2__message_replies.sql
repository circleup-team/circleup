-- A message can answer another message of the same group (FEATURE_MESSAGE_REPLIES).
ALTER TABLE messages
    ADD COLUMN reply_to_id UUID REFERENCES messages (id) ON DELETE SET NULL;
