-- Events Service initial schema (task D-07), PostgreSQL database events_db.
-- Group and user IDs belong to other services, so they have no foreign keys.

CREATE TABLE events (
    id           UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id     UUID          NOT NULL,
    title        VARCHAR(200)  NOT NULL,
    description  VARCHAR(2000),
    location     VARCHAR(500),
    starts_at    TIMESTAMPTZ   NOT NULL,
    ends_at      TIMESTAMPTZ,
    status       VARCHAR(16)   NOT NULL DEFAULT 'SCHEDULED',
    created_by   UUID          NOT NULL,
    created_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    cancelled_at TIMESTAMPTZ,
    CONSTRAINT chk_events_title CHECK (btrim(title) <> ''),
    CONSTRAINT chk_events_status CHECK (status IN ('SCHEDULED', 'CANCELLED')),
    CONSTRAINT chk_events_ends_after_start CHECK (ends_at IS NULL OR ends_at > starts_at),
    CONSTRAINT chk_events_cancelled_at CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL))
);

-- Upcoming events of a group, soonest first. Also counts them for R-EVT-2 and finds them for
-- CancelGroupEvents.
CREATE INDEX idx_events_group_upcoming ON events (group_id, starts_at) WHERE status = 'SCHEDULED';
-- Event history of a group, newest first.
CREATE INDEX idx_events_group_starts_at ON events (group_id, starts_at DESC);

-- One answer per member and event. Answering again replaces it.
CREATE TABLE event_rsvps (
    event_id     UUID        NOT NULL REFERENCES events (id) ON DELETE CASCADE,
    user_id      UUID        NOT NULL,
    response     VARCHAR(16) NOT NULL,
    responded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (event_id, user_id),
    CONSTRAINT chk_event_rsvps_response CHECK (response IN ('GOING', 'MAYBE', 'NOT_GOING'))
);

-- A user's RSVPs, for their upcoming events across groups.
CREATE INDEX idx_event_rsvps_user_id ON event_rsvps (user_id);

-- A reminder goes out offset_minutes before the event starts. remind_at is starts_at minus the
-- offset, kept here so the reminder job can find due reminders by index; moving the event must
-- update it. R-EVT-3 caps the reminders of one event.
CREATE TABLE event_reminders (
    id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id       UUID        NOT NULL REFERENCES events (id) ON DELETE CASCADE,
    offset_minutes INTEGER     NOT NULL,
    remind_at      TIMESTAMPTZ NOT NULL,
    sent_at        TIMESTAMPTZ,
    CONSTRAINT uk_event_reminders_offset UNIQUE (event_id, offset_minutes),
    -- 0 is "when it starts"; at most 30 days before.
    CONSTRAINT chk_event_reminders_offset CHECK (offset_minutes BETWEEN 0 AND 43200)
);

-- Reminders not sent yet, by due time, for the reminder job.
CREATE INDEX idx_event_reminders_due ON event_reminders (remind_at) WHERE sent_at IS NULL;

-- A NULL rule in a REGION or ORG row means "not overridden here". GLOBAL must set every rule.
CREATE TABLE rules (
    id                            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    scope                         VARCHAR(16)  NOT NULL,
    scope_id                      VARCHAR(128) NOT NULL,
    events_enabled                BOOLEAN,
    max_upcoming_events_per_group INTEGER,
    max_reminders_per_event       INTEGER,
    updated_by                    UUID,
    updated_at                    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT uk_rules_scope_scope_id UNIQUE (scope, scope_id),
    CONSTRAINT chk_rules_scope CHECK (scope IN ('GLOBAL', 'REGION', 'ORG')),
    CONSTRAINT chk_rules_global_scope_id CHECK (scope <> 'GLOBAL' OR scope_id = 'GLOBAL'),
    CONSTRAINT chk_rules_global_complete CHECK (
        scope <> 'GLOBAL'
        OR num_nulls(events_enabled, max_upcoming_events_per_group, max_reminders_per_event) = 0
    ),
    CONSTRAINT chk_rules_max_upcoming CHECK (max_upcoming_events_per_group >= 1),
    -- 0 turns reminders off.
    CONSTRAINT chk_rules_max_reminders CHECK (max_reminders_per_event >= 0)
);

-- Defaults of R-EVT-1 to R-EVT-3, in column order.
INSERT INTO rules (scope, scope_id, events_enabled, max_upcoming_events_per_group, max_reminders_per_event)
VALUES ('GLOBAL', 'GLOBAL', TRUE, 20, 3);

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
