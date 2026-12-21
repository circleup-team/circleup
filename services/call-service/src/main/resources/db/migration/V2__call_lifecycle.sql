-- Join, decline, leave and end of a call (task D-05, FR-CALL-03 to FR-CALL-07).

-- Why a call ended, and who ended it when someone pressed "end for everyone".
-- Rows ended before this migration keep a NULL reason.
ALTER TABLE calls
    ADD COLUMN end_reason VARCHAR(32),
    ADD COLUMN ended_by   UUID,
    ADD CONSTRAINT chk_calls_end_reason CHECK (
        end_reason IS NULL
        OR (status = 'ENDED' AND end_reason IN ('ENDED_BY_USER', 'EVERYONE_LEFT', 'EVERYONE_DECLINED', 'ROOM_FAILED'))
    ),
    ADD CONSTRAINT chk_calls_ended_by CHECK (ended_by IS NULL OR end_reason = 'ENDED_BY_USER');

-- FR-CALL-04: members who turned down the ring. A call nobody answers ends once every member
-- other than the caller is here.
CREATE TABLE call_declines (
    call_id     UUID        NOT NULL REFERENCES calls (id) ON DELETE CASCADE,
    user_id     UUID        NOT NULL,
    declined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (call_id, user_id)
);
