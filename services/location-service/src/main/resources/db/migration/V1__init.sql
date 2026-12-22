-- Only session metadata belongs here. Live positions are owned by Redis GEO.
CREATE TABLE location_shares (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    group_id UUID NOT NULL,
    type VARCHAR(4) NOT NULL CHECK (type IN ('LIVE','PIN')),
    started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ,
    stopped_at TIMESTAMPTZ,
    active BOOLEAN NOT NULL DEFAULT true,
    CHECK ((type = 'LIVE' AND expires_at IS NOT NULL AND expires_at > started_at)
        OR (type = 'PIN' AND expires_at IS NULL)),
    CHECK (active = (stopped_at IS NULL)),
    CHECK (stopped_at IS NULL OR stopped_at >= started_at),
    UNIQUE (id, type)
);
CREATE UNIQUE INDEX uq_location_active_live ON location_shares (user_id, group_id)
    WHERE active AND type = 'LIVE';
CREATE INDEX ix_location_active_group ON location_shares (group_id, user_id) WHERE active;
CREATE INDEX ix_location_active_user ON location_shares (user_id) WHERE active;
CREATE INDEX ix_location_expiry ON location_shares (expires_at) WHERE active AND type = 'LIVE';

-- Shared primary key. The discriminator prevents attaching a pin to a LIVE session.
CREATE TABLE pins (
    id UUID PRIMARY KEY,
    share_type VARCHAR(4) NOT NULL DEFAULT 'PIN' CHECK (share_type = 'PIN'),
    lat DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
    lng DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
    label VARCHAR(255),
    FOREIGN KEY (id, share_type) REFERENCES location_shares (id, type) ON DELETE CASCADE
);

CREATE TABLE rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scope VARCHAR(16) NOT NULL CHECK (scope IN ('GLOBAL','REGION','ORG')),
    scope_id VARCHAR(128) NOT NULL,
    location_enabled BOOLEAN,
    max_live_share_duration_minutes INTEGER CHECK (max_live_share_duration_minutes > 0),
    min_seconds_between_updates INTEGER CHECK (min_seconds_between_updates > 0),
    updated_by UUID,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (scope, scope_id),
    CHECK (num_nonnulls(location_enabled, max_live_share_duration_minutes, min_seconds_between_updates) > 0),
    CHECK (scope_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
    CHECK ((scope = 'GLOBAL' AND scope_id = 'GLOBAL' AND location_enabled IS NOT NULL
        AND max_live_share_duration_minutes IS NOT NULL AND min_seconds_between_updates IS NOT NULL)
        OR (scope <> 'GLOBAL' AND upper(scope_id) <> 'GLOBAL'))
);
INSERT INTO rules (scope, scope_id, location_enabled, max_live_share_duration_minutes, min_seconds_between_updates)
VALUES ('GLOBAL', 'GLOBAL', true, 480, 2);

CREATE TABLE audit_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id UUID NOT NULL,
    action VARCHAR(64) NOT NULL,
    target_scope VARCHAR(16) NOT NULL,
    target_scope_id VARCHAR(128) NOT NULL,
    old_value TEXT,
    new_value TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_location_audit ON audit_log (target_scope, target_scope_id, created_at);
