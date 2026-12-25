-- How an expense was split, for its card in the group chat. NULL on expenses made before this.
ALTER TABLE expenses ADD COLUMN split_type VARCHAR(16);

ALTER TABLE expenses ADD CONSTRAINT chk_expenses_split_type
    CHECK (split_type IN ('EQUAL', 'AMOUNT', 'PERCENT'));
