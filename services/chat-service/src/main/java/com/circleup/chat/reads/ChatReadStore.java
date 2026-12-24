package com.circleup.chat.reads;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * The {@code chat_reads} table: how far each member has read in each group.
 */
@Repository
public class ChatReadStore {

    /** A read position only moves forward, so a late request from another tab cannot move it back. */
    private static final String ADVANCE = """
            INSERT INTO chat_reads (group_id, user_id, last_read_message_id, last_read_at, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT (group_id, user_id) DO UPDATE
            SET last_read_message_id = EXCLUDED.last_read_message_id,
                last_read_at = EXCLUDED.last_read_at,
                updated_at = EXCLUDED.updated_at
            WHERE chat_reads.last_read_at < EXCLUDED.last_read_at""";

    private final JdbcTemplate jdbc;

    public ChatReadStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * @param messageId the newest message the user has now read
     * @param createdAt its {@code created_at}
     */
    public void advance(UUID groupId, UUID userId, UUID messageId, Instant createdAt, Instant now) {
        jdbc.update(ADVANCE, groupId, userId, messageId, utc(createdAt), utc(now));
    }

    /** Empty when the user has never read the group's chat. */
    public Optional<ReadPosition> find(UUID groupId, UUID userId) {
        return jdbc.query("""
                        SELECT last_read_message_id, last_read_at FROM chat_reads
                        WHERE group_id = ? AND user_id = ?""",
                (rs, row) -> new ReadPosition(
                        rs.getObject("last_read_message_id", UUID.class),
                        rs.getObject("last_read_at", OffsetDateTime.class).toInstant()),
                groupId, userId).stream().findFirst();
    }

    private static OffsetDateTime utc(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }

    /**
     * @param lastReadMessageId null if that message no longer exists
     * @param lastReadAt        {@code created_at} of the newest message read
     */
    public record ReadPosition(UUID lastReadMessageId, Instant lastReadAt) {
    }
}
