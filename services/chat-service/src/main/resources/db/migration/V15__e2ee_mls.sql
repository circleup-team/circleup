-- End-to-end encryption (RFC 9420 MLS) tables and ciphertext columns.
-- Legacy plaintext rows remain readable with e2ee_version IS NULL.

ALTER TABLE messages DROP CONSTRAINT chk_messages_body;

ALTER TABLE messages
    ADD COLUMN e2ee_version          INTEGER,
    ADD COLUMN e2ee_epoch            BIGINT,
    ADD COLUMN e2ee_ciphertext       TEXT,
    ADD COLUMN e2ee_sender_device_id UUID;

ALTER TABLE messages
    ADD CONSTRAINT chk_messages_body CHECK (
        deleted_at IS NOT NULL
        OR body IS NOT NULL
        OR attachment_id IS NOT NULL
        OR (e2ee_version IS NOT NULL AND e2ee_ciphertext IS NOT NULL)
    ),
    ADD CONSTRAINT chk_messages_e2ee_no_plaintext CHECK (
        e2ee_version IS NULL OR body IS NULL
    );

ALTER TABLE chat_slow_mode_queue
    ADD COLUMN e2ee_version          INTEGER,
    ADD COLUMN e2ee_epoch            BIGINT,
    ADD COLUMN e2ee_ciphertext       TEXT,
    ADD COLUMN e2ee_sender_device_id UUID;

CREATE TABLE e2ee_devices (
    device_id            UUID PRIMARY KEY,
    user_id              UUID         NOT NULL,
    label                VARCHAR(100),
    signature_public_key TEXT         NOT NULL,
    created_at           TIMESTAMPTZ  NOT NULL DEFAULT now(),
    last_seen_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
    revoked_at           TIMESTAMPTZ
);

CREATE INDEX idx_e2ee_devices_user_active ON e2ee_devices (user_id) WHERE revoked_at IS NULL;

CREATE TABLE e2ee_key_packages (
    id              UUID PRIMARY KEY,
    user_id         UUID        NOT NULL,
    device_id       UUID        NOT NULL REFERENCES e2ee_devices(device_id) ON DELETE CASCADE,
    ciphersuite     INTEGER     NOT NULL,
    key_package_b64 TEXT        NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    claimed_at      TIMESTAMPTZ
);

CREATE INDEX idx_e2ee_key_packages_device_unclaimed
    ON e2ee_key_packages (device_id, created_at)
    WHERE claimed_at IS NULL;

CREATE TABLE e2ee_key_backups (
    user_id        UUID PRIMARY KEY,
    kdf            VARCHAR(32) NOT NULL,
    iterations     INTEGER     NOT NULL,
    salt_b64       TEXT        NOT NULL,
    iv_b64         TEXT        NOT NULL,
    ciphertext_b64 TEXT        NOT NULL,
    version        INTEGER     NOT NULL DEFAULT 1,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_e2ee_backup_iterations CHECK (iterations >= 100000)
);

CREATE TABLE e2ee_group_messages (
    id               UUID PRIMARY KEY,
    group_id         UUID        NOT NULL,
    seq              BIGSERIAL   NOT NULL,
    kind             VARCHAR(16) NOT NULL,
    epoch            BIGINT      NOT NULL,
    sender_user_id   UUID        NOT NULL,
    sender_device_id UUID        NOT NULL,
    target_device_id UUID,
    payload_b64      TEXT        NOT NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_e2ee_group_msg_kind CHECK (kind IN ('WELCOME', 'COMMIT'))
);

CREATE INDEX idx_e2ee_group_messages_group_seq ON e2ee_group_messages (group_id, seq);
CREATE INDEX idx_e2ee_group_messages_target ON e2ee_group_messages (target_device_id, group_id, seq)
    WHERE target_device_id IS NOT NULL;
