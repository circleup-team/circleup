-- When an expense was taken out of the list. A removed one that everybody had paid still counts, so that
-- the payments for it do not turn into new debts; any other is cancelled at the same time.
ALTER TABLE expenses ADD COLUMN removed_at TIMESTAMPTZ;
