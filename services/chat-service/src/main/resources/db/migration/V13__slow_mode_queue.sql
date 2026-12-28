CREATE TABLE IF NOT EXISTS chat_slow_mode_queue (
    id UUID PRIMARY KEY,
    group_id UUID NOT NULL,
    sender_id UUID NOT NULL,
    org_id VARCHAR(120),
    region VARCHAR(120),
    body TEXT,
    reply_to_id UUID,
    attachment_id UUID,
    attachment_kind VARCHAR(16),
    attachment_file_name VARCHAR(255),
    attachment_content_type VARCHAR(128),
    attachment_size_bytes BIGINT,
    attachment_duration_ms INTEGER,
    scheduled_release_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    status VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    failure_reason TEXT,
    released_message_id UUID
);

CREATE INDEX IF NOT EXISTS idx_slow_mode_queue_due
    ON chat_slow_mode_queue (status, scheduled_release_at ASC, created_at ASC)
    WHERE status = 'PENDING';

CREATE INDEX IF NOT EXISTS idx_slow_mode_queue_user
    ON chat_slow_mode_queue (group_id, sender_id, status, scheduled_release_at ASC, created_at ASC);
