-- Calls to some members of a group, and ringing again (FEATURE_CALL_MEMBERS).

-- FALSE when the caller chose whom to ring: only those in call_rings were rung, and the call ends
-- once all of them have declined. last_rung_at is set when someone in the call rings again; a call
-- nobody answers then ends that much later.
ALTER TABLE calls
    ADD COLUMN rings_everyone BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN last_rung_at   TIMESTAMPTZ;

-- When they were last rung.
ALTER TABLE call_rings
    ADD COLUMN rung_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
