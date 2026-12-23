ALTER TABLE settlements ADD COLUMN idempotency_key UUID;

CREATE UNIQUE INDEX idx_settlements_idempotency
    ON settlements (group_id, from_user_id, idempotency_key);
