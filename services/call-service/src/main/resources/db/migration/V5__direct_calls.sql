-- Direct 1:1 personal calls (PR #3 / FEATURE_DIRECT_CALLS) + R-CALL-5 rule (direct_calls_enabled).
ALTER TABLE calls ALTER COLUMN group_id DROP NOT NULL;

ALTER TABLE calls
    ADD COLUMN call_scope VARCHAR(16) NOT NULL DEFAULT 'GROUP',
    ADD COLUMN target_user_id UUID,
    ADD COLUMN conversation_id UUID;

ALTER TABLE calls
    ADD CONSTRAINT chk_calls_scope CHECK (call_scope IN ('GROUP', 'DIRECT')),
    ADD CONSTRAINT chk_calls_scope_targets CHECK (
        (call_scope = 'GROUP' AND group_id IS NOT NULL AND target_user_id IS NULL)
        OR (call_scope = 'DIRECT' AND group_id IS NULL AND target_user_id IS NOT NULL AND started_by <> target_user_id)
    );

-- At most one ringing or active direct call between any two users, regardless of who started it.
CREATE UNIQUE INDEX uk_calls_one_open_direct_pair
    ON calls (LEAST(started_by, target_user_id), GREATEST(started_by, target_user_id))
    WHERE call_scope = 'DIRECT' AND status <> 'ENDED';

CREATE INDEX idx_calls_direct_pair_started
    ON calls (LEAST(started_by, target_user_id), GREATEST(started_by, target_user_id), started_at DESC);

ALTER TABLE rules
    ADD COLUMN direct_calls_enabled BOOLEAN;

UPDATE rules SET direct_calls_enabled = TRUE WHERE scope = 'GLOBAL';

ALTER TABLE rules DROP CONSTRAINT chk_rules_global_complete;
ALTER TABLE rules
    ADD CONSTRAINT chk_rules_global_complete CHECK (
        scope <> 'GLOBAL'
        OR num_nulls(calls_enabled, max_participants, max_duration_minutes, video_allowed, direct_calls_enabled) = 0
    );
