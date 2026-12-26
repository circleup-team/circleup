package com.circleup.call.calls;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Rows of {@code call_rings}: who a call rang, and when last. */
@Repository
public class CallRingStore {

    private static final String AWAY = """
            SELECT u.user_id, r.rung_at, d.declined_at, p.left_at
            FROM (SELECT user_id FROM call_rings WHERE call_id = :callId
                  UNION SELECT user_id FROM call_declines WHERE call_id = :callId
                  UNION SELECT user_id FROM call_participants WHERE call_id = :callId) u
            LEFT JOIN call_rings r ON r.call_id = :callId AND r.user_id = u.user_id
            LEFT JOIN call_declines d ON d.call_id = :callId AND d.user_id = u.user_id
            LEFT JOIN (SELECT user_id, max(left_at) AS left_at, bool_or(left_at IS NULL) AS present
                       FROM call_participants WHERE call_id = :callId GROUP BY user_id) p ON p.user_id = u.user_id
            WHERE p.present IS NOT TRUE
            ORDER BY u.user_id
            """;

    private final JdbcClient jdbc;

    public CallRingStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** Ringing someone again replaces the time. */
    public void save(UUID callId, Collection<UUID> userIds, Instant rungAt) {
        if (userIds.isEmpty()) {
            return;
        }
        jdbc.sql("""
                        INSERT INTO call_rings (call_id, user_id, rung_at)
                        SELECT :callId, unnest(CAST(:userIds AS uuid[])), :rungAt
                        ON CONFLICT (call_id, user_id) DO UPDATE SET rung_at = excluded.rung_at
                        """)
                .param("callId", callId)
                .param("userIds", userIds.stream().map(UUID::toString).collect(Collectors.joining(",", "{", "}")))
                .param("rungAt", Timestamp.from(rungAt))
                .update();
    }

    public Set<UUID> findUserIds(UUID callId) {
        return new HashSet<>(jdbc.sql("SELECT user_id FROM call_rings WHERE call_id = :callId")
                .param("callId", callId).query(UUID.class).list());
    }

    /** Everyone who was rung, declined or was in the call, and is not in it now. */
    public List<AwayMemberDto> findAway(UUID callId) {
        return jdbc.sql(AWAY).param("callId", callId)
                .query((row, index) -> new AwayMemberDto(
                        row.getObject("user_id", UUID.class),
                        instant(row.getTimestamp("rung_at")),
                        instant(row.getTimestamp("declined_at")),
                        instant(row.getTimestamp("left_at"))))
                .list();
    }

    private static Instant instant(Timestamp value) {
        return value == null ? null : value.toInstant();
    }
}
