-- Call history ("my calls").

-- Who was rung when a call started, so that a call someone missed shows in their history. Calls
-- from before this migration have no rows: only those who joined, declined or started them see them.
CREATE TABLE call_rings (
    call_id UUID NOT NULL REFERENCES calls (id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    PRIMARY KEY (call_id, user_id)
);

-- A user's calls, whichever way they were part of them.
CREATE INDEX idx_call_rings_user_id ON call_rings (user_id);
CREATE INDEX idx_call_participants_user_id ON call_participants (user_id);
CREATE INDEX idx_call_declines_user_id ON call_declines (user_id);
CREATE INDEX idx_calls_started_by ON calls (started_by);
