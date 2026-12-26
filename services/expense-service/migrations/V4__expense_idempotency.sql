-- A retried "Add expense" returns the first expense instead of saving a second one.
-- Both are NULL on expenses made before this, or by a client that sends no Idempotency-Key.
ALTER TABLE expenses ADD COLUMN created_by UUID;
ALTER TABLE expenses ADD COLUMN idempotency_key UUID;

CREATE UNIQUE INDEX uk_expenses_idempotency
    ON expenses (group_id, created_by, idempotency_key) WHERE idempotency_key IS NOT NULL;
