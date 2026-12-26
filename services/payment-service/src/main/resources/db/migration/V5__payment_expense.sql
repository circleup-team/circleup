-- The expense a payment is for; NULL when it pays the balance between two members.
ALTER TABLE payments ADD COLUMN expense_id uuid;
