-- Expense Service initial schema (Task B-09), PostgreSQL database expense_db.
-- Group and user IDs belong to other services, so they have no foreign keys.
-- Money values are stored in integer minor units (cents/paise) to avoid floating-point errors.

CREATE TABLE expenses (
    id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id     UUID         NOT NULL,
    paid_by      UUID         NOT NULL,
    title        VARCHAR(160) NOT NULL,
    description  TEXT,
    amount_cents BIGINT       NOT NULL,
    currency     CHAR(3)      NOT NULL DEFAULT 'INR',
    status       VARCHAR(16)  NOT NULL DEFAULT 'OPEN',
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_expenses_amount_cents CHECK (amount_cents > 0),
    CONSTRAINT chk_expenses_status CHECK (status IN ('OPEN', 'SETTLED', 'CANCELLED'))
);

CREATE INDEX idx_expenses_group_created_at ON expenses (group_id, created_at DESC);
CREATE INDEX idx_expenses_group_status ON expenses (group_id, status);

CREATE TABLE expense_splits (
    id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    expense_id  UUID        NOT NULL REFERENCES expenses (id) ON DELETE CASCADE,
    user_id     UUID        NOT NULL,
    share_cents BIGINT      NOT NULL,
    settled     BOOLEAN     NOT NULL DEFAULT FALSE,
    settled_at  TIMESTAMPTZ,
    CONSTRAINT uk_expense_splits_expense_user UNIQUE (expense_id, user_id),
    CONSTRAINT chk_expense_splits_share_cents CHECK (share_cents >= 0),
    CONSTRAINT chk_expense_splits_settled_at CHECK (settled = (settled_at IS NOT NULL))
);

CREATE INDEX idx_expense_splits_user_unsettled ON expense_splits (user_id) WHERE settled = FALSE;

CREATE TABLE settlements (
    id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id     UUID        NOT NULL,
    from_user_id UUID        NOT NULL,
    to_user_id   UUID        NOT NULL,
    amount_cents BIGINT      NOT NULL,
    currency     CHAR(3)     NOT NULL DEFAULT 'INR',
    note         TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_settlements_amount_cents CHECK (amount_cents > 0),
    CONSTRAINT chk_settlements_distinct_users CHECK (from_user_id <> to_user_id)
);

CREATE INDEX idx_settlements_group_created_at ON settlements (group_id, created_at DESC);

-- A NULL rule in a REGION or ORG row means "not overridden here". GLOBAL must set every rule.
CREATE TABLE rules (
    id                           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    scope                        VARCHAR(16)  NOT NULL,
    scope_id                     VARCHAR(128) NOT NULL,
    -- R-EXP-1
    expenses_enabled             BOOLEAN,
    -- R-EXP-2
    max_expense_amount_cents     BIGINT,
    -- R-EXP-3
    max_participants_per_expense INTEGER,
    updated_by                   UUID,
    updated_at                   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT uk_rules_scope_scope_id UNIQUE (scope, scope_id),
    CONSTRAINT chk_rules_scope CHECK (scope IN ('GLOBAL', 'REGION', 'ORG')),
    CONSTRAINT chk_rules_global_scope_id CHECK (scope <> 'GLOBAL' OR scope_id = 'GLOBAL'),
    CONSTRAINT chk_rules_global_complete CHECK (
        scope <> 'GLOBAL'
        OR num_nulls(expenses_enabled, max_expense_amount_cents, max_participants_per_expense) = 0
    ),
    CONSTRAINT chk_rules_max_expense_amount CHECK (max_expense_amount_cents >= 1),
    CONSTRAINT chk_rules_max_participants CHECK (max_participants_per_expense >= 2)
);

-- Defaults for R-EXP-1 to R-EXP-3.
INSERT INTO rules (scope, scope_id, expenses_enabled, max_expense_amount_cents, max_participants_per_expense)
VALUES ('GLOBAL', 'GLOBAL', TRUE, 10000000, 50);

CREATE TABLE audit_log (
    id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id        UUID         NOT NULL,
    action          VARCHAR(64)  NOT NULL,
    target_scope    VARCHAR(16)  NOT NULL,
    target_scope_id VARCHAR(128) NOT NULL,
    old_value       TEXT,
    new_value       TEXT         NOT NULL,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_log_scope ON audit_log (target_scope, target_scope_id);
CREATE INDEX idx_audit_log_created_at ON audit_log (created_at);
