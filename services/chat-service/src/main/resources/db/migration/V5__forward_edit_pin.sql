-- Forward, edit, and pin support on chat messages.
ALTER TABLE messages
    ADD COLUMN edited_at TIMESTAMPTZ,
    ADD COLUMN forwarded_from_group_id UUID,
    ADD COLUMN forwarded_from_message_id UUID,
    ADD COLUMN pinned_at TIMESTAMPTZ,
    ADD COLUMN pinned_by UUID;

CREATE INDEX idx_messages_group_pinned ON messages (group_id, pinned_at);
