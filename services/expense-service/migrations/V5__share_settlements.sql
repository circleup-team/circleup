-- Support per-expense share settlements, paying on behalf of another member,
-- and recording who logged the payment (for payer/admin recording).
ALTER TABLE settlements
    ADD COLUMN expense_id UUID REFERENCES expenses (id) ON DELETE SET NULL,
    ADD COLUMN on_behalf_of_user_id UUID,
    ADD COLUMN recorded_by UUID;

ALTER TABLE settlements
    ADD CONSTRAINT chk_settlements_on_behalf_distinct
    CHECK (
        on_behalf_of_user_id IS NULL
        OR (on_behalf_of_user_id <> from_user_id AND on_behalf_of_user_id <> to_user_id)
    );

CREATE INDEX idx_settlements_expense_id
    ON settlements (expense_id)
    WHERE expense_id IS NOT NULL;
