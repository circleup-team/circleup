-- Add user-wide token revocation watermark (Task C-08)
-- After revocation the signed sessionEpoch must match this timestamp, including after unblock.

ALTER TABLE users
    ADD COLUMN tokens_valid_after TIMESTAMPTZ;
