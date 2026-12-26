-- Chat Service initial schema (task D-18), PostgreSQL database chat_db.
-- Group and user IDs belong to other services, so they have no foreign keys.

-- One row per chat message in a group. SYSTEM messages (D-20) have no sender.
CREATE TABLE messages (
    id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id          UUID        NOT NULL,
    sender_id         UUID,
    type              VARCHAR(16) NOT NULL DEFAULT 'TEXT',
    -- NULL once the message is deleted (D-20); the row stays so the history keeps its place.
    body              TEXT,
    -- Chosen by the sending app, so that a retried send stores the message only once.
    client_message_id UUID,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at        TIMESTAMPTZ,
    deleted_by        UUID,
    CONSTRAINT chk_messages_type CHECK (type IN ('TEXT', 'SYSTEM')),
    CONSTRAINT chk_messages_sender CHECK ((type = 'TEXT') = (sender_id IS NOT NULL)),
    CONSTRAINT chk_messages_body CHECK (deleted_at IS NOT NULL OR body IS NOT NULL),
    CONSTRAINT chk_messages_deleted CHECK ((deleted_at IS NULL) = (deleted_by IS NULL))
);

-- History of a group, newest first, paged by (created_at, id).
CREATE INDEX idx_messages_group_created ON messages (group_id, created_at DESC, id DESC);
-- A retried send finds the message it already stored.
CREATE UNIQUE INDEX uk_messages_client_message_id
    ON messages (group_id, sender_id, client_message_id) WHERE client_message_id IS NOT NULL;

-- How far each member has read in each group, for unread counts (D-20).
CREATE TABLE chat_reads (
    group_id             UUID        NOT NULL,
    user_id              UUID        NOT NULL,
    last_read_message_id UUID        REFERENCES messages (id) ON DELETE SET NULL,
    -- created_at of the newest message the user has read.
    last_read_at         TIMESTAMPTZ NOT NULL,
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (group_id, user_id)
);

CREATE INDEX idx_chat_reads_user ON chat_reads (user_id);

-- A NULL rule in a REGION or ORG row means "not overridden here". GLOBAL must set every rule.
CREATE TABLE rules (
    id                      UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    scope                   VARCHAR(16)  NOT NULL,
    scope_id                VARCHAR(128) NOT NULL,
    chat_enabled            BOOLEAN,
    max_message_length      INTEGER,
    max_messages_per_minute INTEGER,
    updated_by              UUID,
    updated_at              TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT uk_rules_scope_scope_id UNIQUE (scope, scope_id),
    CONSTRAINT chk_rules_scope CHECK (scope IN ('GLOBAL', 'REGION', 'ORG')),
    CONSTRAINT chk_rules_global_scope_id CHECK (scope <> 'GLOBAL' OR scope_id = 'GLOBAL'),
    CONSTRAINT chk_rules_global_complete CHECK (
        scope <> 'GLOBAL'
        OR num_nulls(chat_enabled, max_message_length, max_messages_per_minute) = 0
    ),
    CONSTRAINT chk_rules_max_message_length CHECK (max_message_length BETWEEN 1 AND 4000),
    CONSTRAINT chk_rules_max_messages_per_minute CHECK (max_messages_per_minute BETWEEN 1 AND 600)
);

-- Defaults of R-CHAT-1 to R-CHAT-3, in column order.
INSERT INTO rules (scope, scope_id, chat_enabled, max_message_length, max_messages_per_minute)
VALUES ('GLOBAL', 'GLOBAL', TRUE, 2000, 30);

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
