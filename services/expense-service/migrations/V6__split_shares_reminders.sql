-- Splitting by shares ("2 shares for Ravi, 1 for Meera"), and one reminder per expense and hour.
ALTER TABLE expenses DROP CONSTRAINT chk_expenses_split_type;
ALTER TABLE expenses ADD CONSTRAINT chk_expenses_split_type
    CHECK (split_type IN ('EQUAL', 'AMOUNT', 'PERCENT', 'SHARES'));
ALTER TABLE expenses ADD COLUMN reminded_at TIMESTAMPTZ;

-- How many shares each person took; only for expenses split by shares.
ALTER TABLE expense_splits ADD COLUMN share_count INTEGER
    CONSTRAINT chk_expense_splits_share_count CHECK (share_count BETWEEN 1 AND 1000);
