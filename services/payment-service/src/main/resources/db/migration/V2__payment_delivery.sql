ALTER TABLE payments ADD COLUMN notified_at timestamptz;
INSERT INTO rules(scope_type, scope_id, payments_enabled, max_amount_cents)
VALUES ('GLOBAL','GLOBAL',false,1000000)
ON CONFLICT (scope_type, scope_id) DO NOTHING;
