-- Auth Service initial schema (Task C-04)
-- Owns users, refresh_tokens, rules, and audit_log in PostgreSQL auth_db.

CREATE TABLE users (
    id            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    name          VARCHAR(120) NOT NULL,
    email         VARCHAR(255) NOT NULL,
    phone         VARCHAR(32)  NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    date_of_birth DATE         NOT NULL,
    region        VARCHAR(64)  NOT NULL,
    org_id        VARCHAR(128),
    role          VARCHAR(16)  NOT NULL DEFAULT 'USER',
    status        VARCHAR(16)  NOT NULL DEFAULT 'ACTIVE',
    avatar_url    VARCHAR(512),
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT uk_users_email  UNIQUE (email),
    CONSTRAINT uk_users_phone  UNIQUE (phone),
    CONSTRAINT chk_users_role  CHECK (role IN ('USER', 'ADMIN')),
    CONSTRAINT chk_users_status CHECK (status IN ('ACTIVE', 'BLOCKED'))
);

CREATE INDEX idx_users_region ON users (region);
CREATE INDEX idx_users_org_id ON users (org_id);

CREATE TABLE refresh_tokens (
    id         UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_hash VARCHAR(128) NOT NULL,
    expires_at TIMESTAMPTZ  NOT NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT uk_refresh_tokens_token_hash UNIQUE (token_hash)
);

CREATE INDEX idx_refresh_tokens_user_id ON refresh_tokens (user_id);
CREATE INDEX idx_refresh_tokens_expires_at ON refresh_tokens (expires_at);

CREATE TABLE rules (
    id                   UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    scope                VARCHAR(16)  NOT NULL,
    scope_id             VARCHAR(128) NOT NULL,
    min_age              INTEGER,
    max_age              INTEGER,
    registration_enabled BOOLEAN,
    updated_by           UUID,
    updated_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT uk_rules_scope_scope_id UNIQUE (scope, scope_id),
    CONSTRAINT chk_rules_scope CHECK (scope IN ('GLOBAL', 'REGION', 'ORG')),
    CONSTRAINT chk_rules_global_scope_id CHECK (scope <> 'GLOBAL' OR scope_id = 'GLOBAL'),
    CONSTRAINT chk_rules_min_age_positive CHECK (min_age IS NULL OR min_age > 0),
    CONSTRAINT chk_rules_max_age_positive CHECK (max_age IS NULL OR max_age > 0),
    CONSTRAINT chk_rules_age_bounds CHECK (min_age IS NULL OR max_age IS NULL OR min_age <= max_age)
);

-- Seed single GLOBAL baseline row:
-- R-AUTH-1: registration age 13..100 inclusive
-- R-AUTH-2: registration enabled by default
INSERT INTO rules (id, scope, scope_id, min_age, max_age, registration_enabled, updated_by, updated_at)
VALUES (
    gen_random_uuid(),
    'GLOBAL',
    'GLOBAL',
    13,
    100,
    TRUE,
    NULL,
    NOW()
);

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

