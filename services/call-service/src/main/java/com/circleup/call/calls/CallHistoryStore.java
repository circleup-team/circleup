package com.circleup.call.calls;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Who was rung, and the calls a user was part of. */
@Repository
public class CallHistoryStore {

    /**
     * The room of a ROOM_FAILED call never existed and nobody was rung, so it is left out. A cursor
     * that is not a known call gives an empty page.
     */
    private static final String FIND_BY_USER = """
            WITH mine AS (
                SELECT id AS call_id FROM calls WHERE started_by = :userId
                UNION SELECT call_id FROM call_participants WHERE user_id = :userId
                UNION SELECT call_id FROM call_declines WHERE user_id = :userId
                UNION SELECT call_id FROM call_rings WHERE user_id = :userId
            )
            SELECT c.*,
                   EXISTS (SELECT 1 FROM call_participants p WHERE p.call_id = c.id AND p.user_id = :userId) AS joined,
                   EXISTS (SELECT 1 FROM call_declines d WHERE d.call_id = c.id AND d.user_id = :userId) AS declined,
                   EXISTS (SELECT 1 FROM call_participants p
                           WHERE p.call_id = c.id AND p.user_id <> c.started_by) AS answered
            FROM calls c
            JOIN mine ON mine.call_id = c.id
            WHERE c.end_reason IS DISTINCT FROM 'ROOM_FAILED'
              AND (CAST(:before AS uuid) IS NULL OR (c.started_at, c.id) < (
                  SELECT b.started_at, b.id FROM calls b WHERE b.id = CAST(:before AS uuid)))
            ORDER BY c.started_at DESC, c.id DESC
            LIMIT :limit
            """;

    private final JdbcClient jdbc;

    public CallHistoryStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public void saveRings(UUID callId, Collection<UUID> userIds) {
        if (userIds.isEmpty()) {
            return;
        }
        jdbc.sql("""
                        INSERT INTO call_rings (call_id, user_id)
                        SELECT :callId, unnest(CAST(:userIds AS uuid[]))
                        ON CONFLICT DO NOTHING
                        """)
                .param("callId", callId)
                .param("userIds", userIds.stream().map(UUID::toString).collect(Collectors.joining(",", "{", "}")))
                .update();
    }

    /** @param before only calls older than this one; null for the newest */
    public List<CallHistoryItemDto> findByUser(UUID userId, UUID before, int limit) {
        return jdbc.sql(FIND_BY_USER)
                .param("userId", userId)
                .param("before", before == null ? null : before.toString())
                .param("limit", limit)
                .query((row, index) -> toItem(row, userId))
                .list();
    }

    private static CallHistoryItemDto toItem(ResultSet row, UUID userId) throws SQLException {
        String endReason = row.getString("end_reason");
        String scope = row.getString("call_scope");
        CallDto call = new CallDto(
                row.getObject("id", UUID.class),
                row.getObject("group_id", UUID.class),
                CallType.valueOf(row.getString("type")),
                CallStatus.valueOf(row.getString("status")),
                row.getObject("started_by", UUID.class),
                row.getObject("event_id", UUID.class),
                instant(row, "started_at"),
                instant(row, "ended_at"),
                endReason == null ? null : CallEndReason.valueOf(endReason),
                scope == null ? CallScope.GROUP : CallScope.valueOf(scope),
                row.getObject("target_user_id", UUID.class),
                row.getObject("conversation_id", UUID.class));
        return new CallHistoryItemDto(call, outcome(call, userId, row), row.getBoolean("answered"));
    }

    private static CallOutcome outcome(CallDto call, UUID userId, ResultSet row) throws SQLException {
        if (call.startedBy().equals(userId)) {
            return CallOutcome.OUTGOING;
        }
        if (row.getBoolean("joined")) {
            return CallOutcome.JOINED;
        }
        if (row.getBoolean("declined")) {
            return CallOutcome.DECLINED;
        }
        return call.status() == CallStatus.ENDED ? CallOutcome.MISSED : CallOutcome.WAITING;
    }

    private static Instant instant(ResultSet row, String column) throws SQLException {
        Timestamp value = row.getTimestamp(column);
        return value == null ? null : value.toInstant();
    }
}
