CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_open_pair
    ON payments (group_id, payer_id, payee_id)
    WHERE status IN ('PENDING', 'CREATED');

