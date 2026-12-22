-- Auto-end of calls (task D-06): a ring nobody answers, and calls past R-CALL-3.

ALTER TABLE calls
    DROP CONSTRAINT chk_calls_end_reason,
    ADD CONSTRAINT chk_calls_end_reason CHECK (
        end_reason IS NULL
        OR (status = 'ENDED' AND end_reason IN (
            'ENDED_BY_USER', 'EVERYONE_LEFT', 'EVERYONE_DECLINED', 'ROOM_FAILED', 'NO_ANSWER', 'MAX_DURATION'))
    );
