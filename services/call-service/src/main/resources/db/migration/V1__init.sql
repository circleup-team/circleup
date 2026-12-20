-- Call Service initial schema (task D-03), PostgreSQL database call_db.
-- Group, user and event IDs belong to other services, so they have no foreign keys.

CREATE TABLE calls (
    id         UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id   UUID         NOT NULL,
    room_name  VARCHAR(128) NOT NULL,
    type       VARCHAR(16)  NOT NULL,
    status     VARCHAR(16)  NOT NULL DEFAULT 'RINGING',
    started_by UUID         NOT NULL,
    -- Region and organisation of started_by. The auto-end job has no user request to read
    -- them from, and needs them to find the call's max duration (R-CALL-3).
    region     VARCHAR(64)  NOT NULL,
    org_id     VARCHAR(128),
    event_id   UUID,
    started_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    ended_at   TIMESTAMPTZ,
    CONSTRAINT uk_calls_room_name UNIQUE (room_name),
    CONSTRAINT chk_calls_type CHECK (type IN ('AUDIO', 'VIDEO')),
    CONSTRAINT chk_calls_status CHECK (status IN ('RINGING', 'ACTIVE', 'ENDED')),
    CONSTRAINT chk_calls_ended_at CHECK ((status = 'ENDED') = (ended_at IS NOT NULL))
);

-- FR-CALL-01: a group has at most one call that has not ended.
CREATE UNIQUE INDEX uk_calls_one_open_per_group ON calls (group_id) WHERE status <> 'ENDED';
-- Call history of a group, newest first.
CREATE INDEX idx_calls_group_started_at ON calls (group_id, started_at DESC);
-- Open calls by age, for the auto-end job.
CREATE INDEX idx_calls_open_started_at ON calls (started_at) WHERE status <> 'ENDED';

-- One row per stay in a call: someone who leaves and rejoins gets a second row.
CREATE TABLE call_participants (
    id        UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    call_id   UUID        NOT NULL REFERENCES calls (id) ON DELETE CASCADE,
    user_id   UUID        NOT NULL,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    left_at   TIMESTAMPTZ,
    muted     BOOLEAN     NOT NULL DEFAULT FALSE,
    video_on  BOOLEAN     NOT NULL DEFAULT FALSE
);

CREATE INDEX idx_call_participants_call_id ON call_participants (call_id);
-- A user is in a call at most once at a time.
CREATE UNIQUE INDEX uk_call_participants_present ON call_participants (call_id, user_id) WHERE left_at IS NULL;

-- A NULL rule in a REGION or ORG row means "not overridden here". GLOBAL must set every rule.
CREATE TABLE rules (
    id                   UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    scope                VARCHAR(16)  NOT NULL,
    scope_id             VARCHAR(128) NOT NULL,
    calls_enabled        BOOLEAN,
    max_participants     INTEGER,
    max_duration_minutes INTEGER,
    video_allowed        BOOLEAN,
    updated_by           UUID,
    updated_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT uk_rules_scope_scope_id UNIQUE (scope, scope_id),
    CONSTRAINT chk_rules_scope CHECK (scope IN ('GLOBAL', 'REGION', 'ORG')),
    CONSTRAINT chk_rules_global_scope_id CHECK (scope <> 'GLOBAL' OR scope_id = 'GLOBAL'),
    CONSTRAINT chk_rules_global_complete CHECK (
        scope <> 'GLOBAL'
        OR num_nulls(calls_enabled, max_participants, max_duration_minutes, video_allowed) = 0
    ),
    CONSTRAINT chk_rules_max_participants CHECK (max_participants >= 2),
    CONSTRAINT chk_rules_max_duration CHECK (max_duration_minutes >= 1)
);

-- Defaults of R-CALL-1 to R-CALL-4, in column order.
INSERT INTO rules (scope, scope_id, calls_enabled, max_participants, max_duration_minutes, video_allowed)
VALUES ('GLOBAL', 'GLOBAL', TRUE, 8, 60, TRUE);

CREATE TABLE audit_log (
    id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id        UUID         NOT NULL,
    action          VARCHAR(64)  NOT NULL,
    target_scope    VARCHAR(16)  NOT NULL,
    target_scope_id VARCHAR(128) NOT NULL,
    old_value       TEXT,
    new_value       TEXT         NOT NULL,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_log_scope ON audit_log (target_scope, target_scope_id);
CREATE INDEX idx_audit_log_created_at ON audit_log (created_at);
