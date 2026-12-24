ALTER TABLE payments ADD COLUMN next_check_at timestamptz DEFAULT now() NOT NULL;
CREATE INDEX payments_due ON payments (next_check_at, id)
    WHERE status IN ('PENDING','CREATED') OR (status='PAID' AND notified_at IS NULL);

CREATE TABLE payment_reminders (
    group_id uuid NOT NULL,
    payer_id uuid NOT NULL,
    payee_id uuid NOT NULL,
    requested_at timestamptz NOT NULL,
    PRIMARY KEY (group_id, payer_id, payee_id),
    CHECK (payer_id <> payee_id)
);
