package com.circleup.group.friends;

import com.circleup.common.error.ErrorCodes;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/**
 * The {@code friend_requests}, {@code friendships}, {@code privacy_settings} and {@code user_onboarding} tables.
 * Everything that changes how two people stand to each other first takes the lock of that pair, so requests
 * crossing each other, or a request and a block, never miss one another.
 */
@Repository
public class FriendStore {

    /** @param contact what the sender typed, or null when they picked a person */
    record Request(UUID id, UUID senderId, UUID receiverId, String contact, Instant createdAt) {
    }

    public record Friend(UUID userId, Instant since) {
    }

    enum Sent {
        /** The receiver has it now. */
        DELIVERED,
        /** Kept for the sender only. */
        KEPT,
        /** The other one had asked first. */
        ACCEPTED
    }

    private static final RowMapper<Request> REQUEST = (rs, row) -> new Request(
            rs.getObject("id", UUID.class),
            rs.getObject("sender_id", UUID.class),
            rs.getObject("receiver_id", UUID.class),
            rs.getString("contact"),
            instant(rs, "created_at"));

    private final JdbcTemplate jdbc;
    private final DirectContactCache cache;
    private final boolean blocksEnabled;

    public FriendStore(
            JdbcTemplate jdbc,
            DirectContactCache cache,
            @Value("${FEATURE_USER_BLOCKS:true}") boolean blocksEnabled
    ) {
        this.jdbc = jdbc;
        this.cache = cache;
        this.blocksEnabled = blocksEnabled;
    }

    // ---- requests

    /**
     * @param receiverId null when nobody uses the contact
     * @param contact    null when the sender picked a person
     */
    @Transactional
    public Sent send(UUID senderId, UUID receiverId, String contact) {
        if (receiverId == null) {
            insert(senderId, null, contact);
            return Sent.KEPT;
        }
        lock(senderId, receiverId);
        if (areFriends(senderId, receiverId)) {
            throw new FriendException(HttpStatus.CONFLICT, ErrorCodes.ALREADY_FRIENDS, "You are already friends");
        }
        if (blocked(senderId, receiverId)) {
            throw new FriendException(HttpStatus.FORBIDDEN, ErrorCodes.USER_BLOCKED,
                    "You blocked this person. Unblock them first");
        }
        if (blocked(receiverId, senderId)) {
            if (contact == null) {
                throw new FriendException(HttpStatus.FORBIDDEN, ErrorCodes.USER_BLOCKED,
                        "You cannot send this person a friend request");
            }
            insert(senderId, null, contact);
            return Sent.KEPT;
        }
        List<Request> open = jdbc.query("""
                SELECT * FROM friend_requests
                WHERE status = 'PENDING'
                  AND ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))""",
                REQUEST, senderId, receiverId, receiverId, senderId);
        if (open.isEmpty()) {
            insert(senderId, receiverId, contact);
            return Sent.DELIVERED;
        }
        Request request = open.getFirst();
        if (request.senderId().equals(receiverId)) {
            befriend(request);
            return Sent.ACCEPTED;
        }
        // Already asked in another way. A conflict would tell that both ways lead to the same account.
        if (contact != null) {
            insert(senderId, null, contact);
        } else if (request.contact() == null) {
            throw alreadyPending();
        }
        return Sent.KEPT;
    }

    private void insert(UUID senderId, UUID receiverId, String contact) {
        try {
            jdbc.update("INSERT INTO friend_requests (sender_id, receiver_id, contact) VALUES (?, ?, ?)",
                    senderId, receiverId, contact);
        } catch (DuplicateKeyException ex) {
            throw alreadyPending();
        }
    }

    private static FriendException alreadyPending() {
        return new FriendException(HttpStatus.CONFLICT, ErrorCodes.REQUEST_ALREADY_PENDING,
                "You already sent a request. It is still waiting for an answer");
    }

    /** @return the accepted request */
    @Transactional
    public Request accept(UUID receiverId, UUID requestId) {
        Request request = openRequest(requestId, "receiver_id", receiverId);
        lock(request.senderId(), receiverId);
        // Again, now that nobody else can change it: a block or a cancel may have come first.
        request = openRequest(requestId, "receiver_id", receiverId);
        befriend(request);
        return request;
    }

    @Transactional
    public void decline(UUID receiverId, UUID requestId) {
        close(requestId, "receiver_id", receiverId, "DECLINED");
    }

    @Transactional
    public void cancel(UUID senderId, UUID requestId) {
        close(requestId, "sender_id", senderId, "CANCELLED");
    }

    private Request openRequest(UUID requestId, String side, UUID userId) {
        return jdbc.query("SELECT * FROM friend_requests WHERE id = ? AND status = 'PENDING' AND " + side + " = ?",
                REQUEST, requestId, userId).stream().findFirst().orElseThrow(FriendStore::notOpen);
    }

    private void close(UUID requestId, String side, UUID userId, String status) {
        int closed = jdbc.update("UPDATE friend_requests SET status = ?, responded_at = NOW() "
                + "WHERE id = ? AND status = 'PENDING' AND " + side + " = ?", status, requestId, userId);
        if (closed == 0) {
            throw notOpen();
        }
    }

    /** The same for a request of somebody else, one that never was, and one that is answered. */
    private static FriendException notOpen() {
        return new FriendException(HttpStatus.NOT_FOUND, null, "This friend request is no longer open");
    }

    private void befriend(Request request) {
        jdbc.update("UPDATE friend_requests SET status = 'ACCEPTED', responded_at = NOW() WHERE id = ?", request.id());
        jdbc.update("""
                INSERT INTO friendships (user_a, user_b)
                VALUES (LEAST(?::uuid, ?::uuid), GREATEST(?::uuid, ?::uuid)) ON CONFLICT DO NOTHING""",
                request.senderId(), request.receiverId(), request.senderId(), request.receiverId());
        cache.clearPair(request.senderId(), request.receiverId());
    }

    public List<Request> incoming(UUID userId) {
        return jdbc.query("SELECT * FROM friend_requests WHERE receiver_id = ? AND status = 'PENDING' "
                + "ORDER BY created_at DESC, id", REQUEST, userId);
    }

    public List<Request> outgoing(UUID userId) {
        return jdbc.query("SELECT * FROM friend_requests WHERE sender_id = ? AND status = 'PENDING' "
                + "ORDER BY created_at DESC, id", REQUEST, userId);
    }

    // ---- friends

    public boolean areFriends(UUID one, UUID other) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM friendships
                WHERE user_a = LEAST(?::uuid, ?::uuid) AND user_b = GREATEST(?::uuid, ?::uuid))""",
                Boolean.class, one, other, one, other));
    }

    public List<Friend> friendsOf(UUID userId) {
        return jdbc.query("""
                SELECT user_b AS friend, created_at FROM friendships WHERE user_a = ?
                UNION ALL
                SELECT user_a, created_at FROM friendships WHERE user_b = ?""",
                (rs, row) -> new Friend(rs.getObject("friend", UUID.class), instant(rs, "created_at")),
                userId, userId);
    }

    /** Does nothing when they are not friends. */
    @Transactional
    public void removeFriend(UUID userId, UUID friendId) {
        lock(userId, friendId);
        deleteFriendship(userId, friendId);
        cache.clearPair(userId, friendId);
    }

    /** What a block ends: the friendship and any open request, both ways. Call it before the block is stored. */
    @Transactional
    public void separate(UUID one, UUID other) {
        lock(one, other);
        deleteFriendship(one, other);
        jdbc.update("""
                UPDATE friend_requests SET status = 'CANCELLED', responded_at = NOW()
                WHERE status = 'PENDING'
                  AND ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))""",
                one, other, other, one);
        cache.clearPair(one, other);
    }

    private void deleteFriendship(UUID one, UUID other) {
        jdbc.update("DELETE FROM friendships WHERE user_a = LEAST(?::uuid, ?::uuid) AND user_b = GREATEST(?::uuid, ?::uuid)",
                one, other, one, other);
    }

    // ---- blocks, read only: they are written by UserBlockService

    private boolean blocked(UUID blocker, UUID blocked) {
        return blocksEnabled && Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?)",
                Boolean.class, blocker, blocked));
    }

    /** Everybody the user blocked or who blocked them. */
    public Set<UUID> blockedEitherWay(UUID userId) {
        if (!blocksEnabled) {
            return Set.of();
        }
        return new HashSet<>(jdbc.query("""
                SELECT blocked_id AS other FROM user_blocks WHERE blocker_id = ?
                UNION SELECT blocker_id FROM user_blocks WHERE blocked_id = ?""",
                (rs, row) -> rs.getObject("other", UUID.class), userId, userId));
    }

    // ---- privacy

    public PrivacySettings privacyOf(UUID userId) {
        return privacyOf(Set.of(userId)).getOrDefault(userId, PrivacySettings.DEFAULTS);
    }

    /** Only those who changed something. */
    public Map<UUID, PrivacySettings> privacyOf(Collection<UUID> userIds) {
        Map<UUID, PrivacySettings> found = new HashMap<>();
        jdbc.query("SELECT user_id, dm_policy, call_policy FROM privacy_settings WHERE user_id = ANY (?)",
                (ResultSet rs) -> {
                    found.put(rs.getObject("user_id", UUID.class), new PrivacySettings(
                            ContactPolicy.valueOf(rs.getString("dm_policy")),
                            ContactPolicy.valueOf(rs.getString("call_policy"))));
                },
                (Object) userIds.toArray(UUID[]::new));
        return found;
    }

    /** Changes what is not null and returns the settings as they are now. */
    public PrivacySettings savePrivacy(UUID userId, PrivacySettings change) {
        String dm = change.dmPolicy() == null ? null : change.dmPolicy().name();
        String call = change.callPolicy() == null ? null : change.callPolicy().name();
        return jdbc.queryForObject("""
                INSERT INTO privacy_settings AS p (user_id, dm_policy, call_policy)
                VALUES (?, COALESCE(?::varchar, 'FRIENDS_AND_GROUPS'), COALESCE(?::varchar, 'FRIENDS_AND_GROUPS'))
                ON CONFLICT (user_id) DO UPDATE
                SET dm_policy = COALESCE(?::varchar, p.dm_policy),
                    call_policy = COALESCE(?::varchar, p.call_policy),
                    updated_at = NOW()
                RETURNING dm_policy, call_policy""",
                (rs, row) -> new PrivacySettings(
                        ContactPolicy.valueOf(rs.getString("dm_policy")),
                        ContactPolicy.valueOf(rs.getString("call_policy"))),
                userId, dm, call, dm, call);
    }

    // ---- steps after sign-up

    public boolean onboardingDone(UUID userId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM user_onboarding WHERE user_id = ?)", Boolean.class, userId));
    }

    public void finishOnboarding(UUID userId) {
        jdbc.update("INSERT INTO user_onboarding (user_id) VALUES (?) ON CONFLICT DO NOTHING", userId);
    }

    private void lock(UUID one, UUID other) {
        jdbc.query("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", (ResultSet rs) -> {
        }, DirectContactCache.pairKey(one, other));
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        return rs.getObject(column, OffsetDateTime.class).toInstant();
    }
}
