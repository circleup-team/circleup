CREATE TABLE payments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id uuid NOT NULL,
    payer_id uuid NOT NULL,
    payee_id uuid NOT NULL,
    amount_cents bigint NOT NULL CHECK (amount_cents > 0),
    currency char(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
    idempotency_key uuid NOT NULL,
    receipt_number varchar(40) NOT NULL UNIQUE,
    razorpay_order_id text UNIQUE,
    razorpay_payment_id text UNIQUE,
    settlement_id uuid UNIQUE,
    status text NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING','CREATED','PAID','FAILED','EXPIRED')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    paid_at timestamptz,
    CHECK (payer_id <> payee_id),
    CHECK (status <> 'PAID' OR (paid_at IS NOT NULL AND razorpay_payment_id IS NOT NULL)),
    UNIQUE (payer_id, idempotency_key)
);
CREATE INDEX payments_group_history ON payments (group_id, created_at DESC);
CREATE INDEX payments_sent ON payments (payer_id, created_at DESC);
CREATE INDEX payments_received ON payments (payee_id, created_at DESC);
CREATE INDEX payments_reconciliation ON payments (status, updated_at) WHERE settlement_id IS NULL;

CREATE TABLE payment_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    payment_id uuid NOT NULL REFERENCES payments(id),
    provider_event_id text UNIQUE,
    event_type text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payment_events_history ON payment_events (payment_id, created_at);

CREATE TABLE rules (
    scope_type text NOT NULL CHECK (scope_type IN ('GLOBAL','REGION','ORG')),
    scope_id text NOT NULL,
    payments_enabled boolean NOT NULL DEFAULT false,
    max_amount_cents bigint NOT NULL CHECK (max_amount_cents > 0),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (scope_type, scope_id)
);

CREATE TABLE audit_log (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor_id uuid,
    action text NOT NULL,
    resource_id text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
