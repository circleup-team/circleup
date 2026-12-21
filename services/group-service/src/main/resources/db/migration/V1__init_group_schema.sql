-- CircleUp Group Service initial PostgreSQL schema (Flyway V1)

CREATE TABLE groups (
    id          UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    name        VARCHAR(120) NOT NULL,
    owner_id    UUID         NOT NULL,
    description TEXT,
    metadata    JSONB        NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_groups_owner_id ON groups (owner_id);

CREATE TABLE group_members (
    group_id  UUID        NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
    user_id   UUID        NOT NULL,
    role      VARCHAR(32) NOT NULL DEFAULT 'MEMBER',
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (group_id, user_id),
    CONSTRAINT chk_group_members_role_not_blank CHECK (char_length(btrim(role)) > 0)
);

CREATE INDEX idx_group_members_user_id ON group_members (user_id);

CREATE TABLE invites (
    id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id        UUID         NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
    invited_by      UUID         NOT NULL,
    invitee_user_id UUID,
    invitee_contact VARCHAR(255),
    token           VARCHAR(128) NOT NULL UNIQUE,
    status          VARCHAR(32)  NOT NULL DEFAULT 'PENDING',
    expires_at      TIMESTAMPTZ  NOT NULL,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_invites_status CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'REVOKED', 'EXPIRED'))
);

CREATE INDEX idx_invites_group_status ON invites (group_id, status);
CREATE INDEX idx_invites_invitee_user_status ON invites (invitee_user_id, status) WHERE invitee_user_id IS NOT NULL;
CREATE INDEX idx_invites_expires_at ON invites (expires_at);

CREATE TABLE notifications (
    id                UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID         NOT NULL,
    group_id          UUID         REFERENCES groups (id) ON DELETE SET NULL,
    notification_type VARCHAR(64)  NOT NULL,
    title             VARCHAR(255) NOT NULL,
    message           TEXT         NOT NULL,
    data              JSONB        NOT NULL DEFAULT '{}'::jsonb,
    is_read           BOOLEAN      NOT NULL DEFAULT FALSE,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_notifications_user_created ON notifications (user_id, created_at DESC);
CREATE INDEX idx_notifications_user_unread ON notifications (user_id, created_at DESC) WHERE is_read = FALSE;
CREATE INDEX idx_notifications_group_id ON notifications (group_id) WHERE group_id IS NOT NULL;

CREATE TABLE reports (
    id             UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    reporter_id    UUID         NOT NULL,
    group_id       UUID         REFERENCES groups (id) ON DELETE SET NULL,
    target_user_id UUID,
    reason         VARCHAR(128) NOT NULL,
    details        TEXT,
    status         VARCHAR(32)  NOT NULL DEFAULT 'OPEN',
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_reports_status CHECK (status IN ('OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED'))
);

CREATE INDEX idx_reports_status_created ON reports (status, created_at DESC);
CREATE INDEX idx_reports_group_id ON reports (group_id) WHERE group_id IS NOT NULL;
CREATE INDEX idx_reports_target_user_id ON reports (target_user_id) WHERE target_user_id IS NOT NULL;
CREATE INDEX idx_reports_reporter_id ON reports (reporter_id);

CREATE TABLE rules (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    scope      VARCHAR(16) NOT NULL,
    scope_id   VARCHAR(128),
    rules      JSONB       NOT NULL,
    version    INTEGER     NOT NULL DEFAULT 1,
    updated_by UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_rules_scope CHECK (scope IN ('GLOBAL', 'REGION', 'ORG')),
    CONSTRAINT chk_rules_scope_id CHECK (
        (scope = 'GLOBAL' AND scope_id IS NULL) OR
        (scope <> 'GLOBAL' AND scope_id IS NOT NULL AND char_length(btrim(scope_id)) > 0)
    ),
    CONSTRAINT chk_rules_version_positive CHECK (version >= 1),
    CONSTRAINT uq_rules_scope_scope_id UNIQUE NULLS NOT DISTINCT (scope, scope_id)
);

CREATE TABLE audit_log (
    id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id     UUID        NOT NULL,
    action       VARCHAR(64) NOT NULL,
    entity_type  VARCHAR(64) NOT NULL,
    entity_id    UUID        NOT NULL,
    before_state JSONB,
    after_state  JSONB,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_log_entity ON audit_log (entity_type, entity_id, created_at DESC);
CREATE INDEX idx_audit_log_actor_created ON audit_log (actor_id, created_at DESC);

-- Seed default global rules (idempotent)
INSERT INTO rules (scope, scope_id, rules, version, updated_by)
VALUES (
    'GLOBAL',
    NULL,
    '{"minGroupSize": 2, "maxGroupSize": 50, "minAge": 13, "maxAge": 120, "maxImageMb": 10, "maxCallUsers": 8}'::jsonb,
    1,
    NULL
)
ON CONFLICT (scope, scope_id) DO NOTHING;
