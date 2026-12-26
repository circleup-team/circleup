-- When a pin ends; null for a pin that stays until someone removes it, as every older pin does.
ALTER TABLE messages ADD COLUMN pinned_until TIMESTAMPTZ;

CREATE INDEX idx_messages_pinned_until ON messages (pinned_until);
