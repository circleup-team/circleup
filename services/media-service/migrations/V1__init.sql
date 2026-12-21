-- Media Service initial schema (Task B-04), PostgreSQL database media_db.
-- Group, user, and event IDs belong to other services, so they have no foreign keys.

CREATE TABLE albums (
    id          UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id    UUID         NOT NULL,
    name        VARCHAR(120) NOT NULL,
    description TEXT,
    created_by  UUID         NOT NULL,
    event_id    UUID,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_albums_group_created_at ON albums (group_id, created_at DESC);

CREATE TABLE media_items (
    id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    album_id     UUID         NOT NULL REFERENCES albums (id) ON DELETE CASCADE,
    group_id     UUID         NOT NULL,
    uploaded_by  UUID         NOT NULL,
    object_key   VARCHAR(512) NOT NULL,
    content_type VARCHAR(128) NOT NULL,
    size_bytes   BIGINT       NOT NULL,
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT uk_media_items_object_key UNIQUE (object_key),
    CONSTRAINT chk_media_items_size_bytes CHECK (size_bytes > 0)
);

CREATE INDEX idx_media_items_album_created_at ON media_items (album_id, created_at DESC);
CREATE INDEX idx_media_items_group_id ON media_items (group_id);

-- A NULL rule in a REGION or ORG row means "not overridden here". GLOBAL must set every rule.
CREATE TABLE rules (
    id                   UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    scope                VARCHAR(16)  NOT NULL,
    scope_id             VARCHAR(128) NOT NULL,
    -- R-MED-1
    media_enabled        BOOLEAN,
    -- R-MED-2
    max_file_size_mb     INTEGER,
    -- R-MED-3
    max_albums_per_group INTEGER,
    -- R-MED-4
    max_items_per_album  INTEGER,
    updated_by           UUID,
    updated_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT uk_rules_scope_scope_id UNIQUE (scope, scope_id),
    CONSTRAINT chk_rules_scope CHECK (scope IN ('GLOBAL', 'REGION', 'ORG')),
    CONSTRAINT chk_rules_global_scope_id CHECK (scope <> 'GLOBAL' OR scope_id = 'GLOBAL'),
    CONSTRAINT chk_rules_global_complete CHECK (
        scope <> 'GLOBAL'
        OR num_nulls(media_enabled, max_file_size_mb, max_albums_per_group, max_items_per_album) = 0
    ),
    CONSTRAINT chk_rules_max_file_size_mb CHECK (max_file_size_mb >= 1),
    CONSTRAINT chk_rules_max_albums_per_group CHECK (max_albums_per_group >= 1),
    CONSTRAINT chk_rules_max_items_per_album CHECK (max_items_per_album >= 1)
);

-- Defaults for R-MED-1 to R-MED-4.
INSERT INTO rules (scope, scope_id, media_enabled, max_file_size_mb, max_albums_per_group, max_items_per_album)
VALUES ('GLOBAL', 'GLOBAL', TRUE, 10, 20, 100);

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
