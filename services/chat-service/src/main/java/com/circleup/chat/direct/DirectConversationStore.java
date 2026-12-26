package com.circleup.chat.direct;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/**
 * Persistence for 1:1 direct conversations backed by {@code conversations(type='DIRECT')} and
 * {@code direct_conversations}.
 */
@Repository
public class DirectConversationStore {

    private final JdbcTemplate jdbc;

    public DirectConversationStore(JdbcTemplate jdbc) {
        this.jdbc = Objects.requireNonNull(jdbc, "jdbc must not be null");
    }

    /** Exact unsigned UUID pair ordering matching PostgreSQL {@code uuid < uuid}. */
    public record Pair(UUID low, UUID high) {

        public boolean includes(UUID userId) {
            return userId != null && (userId.equals(low) || userId.equals(high));
        }

        public UUID peerOf(UUID userId) {
            if (userId == null) {
                throw new IllegalArgumentException("userId must not be null");
            }
            if (userId.equals(low)) {
                return high;
            }
            if (userId.equals(high)) {
                return low;
            }
            throw new IllegalArgumentException("User " + userId + " is not part of pair");
        }
    }

    public boolean isDirect(UUID conversationId) {
        return findParticipants(conversationId).isPresent();
    }

    public Optional<Pair> findParticipants(UUID conversationId) {
        if (conversationId == null) {
            return Optional.empty();
        }
        return jdbc.query(
                "SELECT user_low, user_high FROM direct_conversations WHERE conversation_id = ?",
                (rs, rowNum) -> new Pair(
                        rs.getObject("user_low", UUID.class),
                        rs.getObject("user_high", UUID.class)),
                conversationId
        ).stream().findFirst();
    }

    public Optional<DirectConversation> findByPair(UUID viewerId, UUID otherUserId) {
        Pair pair = canonicalPair(viewerId, otherUserId);
        return jdbc.query(
                "SELECT conversation_id, created_at FROM direct_conversations WHERE user_low = ? AND user_high = ?",
                (rs, rowNum) -> new DirectConversation(
                        rs.getObject("conversation_id", UUID.class),
                        pair.peerOf(viewerId),
                        rs.getObject("created_at", OffsetDateTime.class).toInstant()),
                pair.low(),
                pair.high()
        ).stream().findFirst();
    }

    /**
     * Returns the existing direct conversation for {@code (actorId, targetId)} or inserts one
     * atomically. Concurrent inserts for the same pair resolve cleanly to the winning row.
     */
    @Transactional
    public DirectConversation getOrCreate(UUID actorId, UUID targetId, Instant now) {
        Optional<DirectConversation> existing = findByPair(actorId, targetId);
        if (existing.isPresent()) {
            return existing.get();
        }
        Pair pair = canonicalPair(actorId, targetId);
        UUID newId = UUID.randomUUID();
        OffsetDateTime ts = now.atOffset(ZoneOffset.UTC);
        jdbc.update("INSERT INTO conversations (id, type, created_at) VALUES (?, 'DIRECT', ?)", newId, ts);
        int inserted = jdbc.update("""
                        INSERT INTO direct_conversations (conversation_id, user_low, user_high, created_at)
                        VALUES (?, ?, ?, ?)
                        ON CONFLICT (user_low, user_high) DO NOTHING""",
                newId, pair.low(), pair.high(), ts);
        if (inserted == 0) {
            jdbc.update("DELETE FROM conversations WHERE id = ?", newId);
            return findByPair(actorId, targetId)
                    .orElseThrow(() -> new IllegalStateException("Direct conversation missing after conflict"));
        }
        return new DirectConversation(newId, pair.peerOf(actorId), now);
    }

    public List<DirectConversation> listForUser(UUID userId) {
        return jdbc.query("""
                        SELECT conversation_id,
                               CASE WHEN user_low = ? THEN user_high ELSE user_low END AS peer_id,
                               created_at
                        FROM direct_conversations
                        WHERE user_low = ? OR user_high = ?
                        ORDER BY created_at DESC""",
                (rs, rowNum) -> new DirectConversation(
                        rs.getObject("conversation_id", UUID.class),
                        rs.getObject("peer_id", UUID.class),
                        rs.getObject("created_at", OffsetDateTime.class).toInstant()),
                userId, userId, userId);
    }

    /** The conversations {@code userId} gets no notifications from. */
    public Set<UUID> mutedBy(UUID userId) {
        return new HashSet<>(jdbc.query(
                "SELECT conversation_id FROM direct_chat_mutes WHERE user_id = ?",
                (rs, rowNum) -> rs.getObject("conversation_id", UUID.class),
                userId));
    }

    public void setMuted(UUID conversationId, UUID userId, boolean muted) {
        if (muted) {
            jdbc.update("INSERT INTO direct_chat_mutes (conversation_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING",
                    conversationId, userId);
        } else {
            jdbc.update("DELETE FROM direct_chat_mutes WHERE conversation_id = ? AND user_id = ?",
                    conversationId, userId);
        }
    }

    /** Compares UUIDs unsigned big-endian (matching PostgreSQL's uuid comparison). */
    public static Pair canonicalPair(UUID a, UUID b) {
        if (a == null || b == null || a.equals(b)) {
            throw new IllegalArgumentException("Direct conversation requires two distinct non-null users");
        }
        int cmp = Long.compareUnsigned(a.getMostSignificantBits(), b.getMostSignificantBits());
        if (cmp == 0) {
            cmp = Long.compareUnsigned(a.getLeastSignificantBits(), b.getLeastSignificantBits());
        }
        return cmp < 0 ? new Pair(a, b) : new Pair(b, a);
    }
}
