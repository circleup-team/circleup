package com.circleup.call.calls;

import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.stereotype.Component;

/**
 * Who is in each open call, as a Redis set under {@code circleup:call:participants:<callId>}.
 * Every member looking at the group screen asks for this, so it is answered from Redis and not
 * from {@code call_participants}.
 *
 * <p>PostgreSQL stays the source of truth; the set follows it after each commit. Besides user IDs
 * the set holds the marker {@value #MARKER}, so a call nobody is in still has a set, and a missing
 * set means "unknown" (not yet built, expired, or lost by Redis). A missing set is rebuilt from the
 * database on the next read, and a join does not create one: a set with just the joiner in it
 * would hide everyone else.
 *
 * <p>The set of a new call lives for the call's max duration (R-CALL-3) plus a grace period, by
 * which time the auto-end job has ended the call and deleted it. A rebuilt set lives only for
 * {@code rebuild-ttl}, since a join that committed while it was rebuilt may be missing from it.
 *
 * <p>Redis failures are logged and never fail a request: reads fall back to the database.
 */
@Component
public class CallPresence {

    static final String KEY_PREFIX = "circleup:call:participants:";
    /** Not a UUID, so never a user ID. */
    static final String MARKER = "_";

    /** Adds ARGV[1] if the set exists. */
    private static final RedisScript<Long> ADD_IF_TRACKED = RedisScript.of("""
            if redis.call('EXISTS', KEYS[1]) == 1 then
              return redis.call('SADD', KEYS[1], ARGV[1])
            end
            return -1
            """, Long.class);

    /** Creates the set from ARGV[2..] with a TTL of ARGV[1] milliseconds, unless it exists. */
    private static final RedisScript<Long> CREATE = RedisScript.of("""
            if redis.call('EXISTS', KEYS[1]) == 1 then
              return 0
            end
            redis.call('SADD', KEYS[1], unpack(ARGV, 2))
            redis.call('PEXPIRE', KEYS[1], ARGV[1])
            return 1
            """, Long.class);

    private static final Logger log = LoggerFactory.getLogger(CallPresence.class);

    private final StringRedisTemplate redis;
    private final CallParticipantRepository participants;
    private final Duration grace;
    private final Duration rebuildTtl;

    public CallPresence(
            StringRedisTemplate redis,
            CallParticipantRepository participants,
            @Value("${circleup.call.presence.grace:PT10M}") Duration grace,
            @Value("${circleup.call.presence.rebuild-ttl:PT1M}") Duration rebuildTtl
    ) {
        if (grace.isNegative() || rebuildTtl.isZero() || rebuildTtl.isNegative()) {
            throw new IllegalArgumentException(
                    "circleup.call.presence.grace must not be negative and rebuild-ttl must be positive");
        }
        this.redis = redis;
        this.participants = participants;
        this.grace = grace;
        this.rebuildTtl = rebuildTtl;
    }

    /** A new call: nobody in it yet. */
    public void callStarted(UUID callId, Duration maxDuration) {
        run("start presence of", callId, () -> redis.execute(CREATE, List.of(key(callId)),
                millis(maxDuration.plus(grace)), MARKER));
    }

    public void joined(UUID callId, UUID userId) {
        run("add " + userId + " to", callId,
                () -> redis.execute(ADD_IF_TRACKED, List.of(key(callId)), userId.toString()));
    }

    public void left(UUID callId, UUID userId) {
        run("remove " + userId + " from", callId, () -> redis.opsForSet().remove(key(callId), userId.toString()));
    }

    public void callEnded(UUID callId) {
        run("delete presence of", callId, () -> redis.delete(key(callId)));
    }

    /**
     * The users in the call now, ordered by ID. Read from Redis; from the database when Redis has
     * no set for the call or cannot be reached.
     */
    public List<UUID> participantIds(UUID callId) {
        String key = key(callId);
        Set<String> members;
        try {
            members = redis.opsForSet().members(key);
        } catch (DataAccessException ex) {
            log.warn("Could not read the participants of call {} from Redis", callId, ex);
            return fromDatabase(callId);
        }
        if (members != null && !members.isEmpty()) {
            try {
                return members.stream()
                        .filter(member -> !MARKER.equals(member))
                        .map(UUID::fromString)
                        .sorted(BY_TEXT)
                        .toList();
            } catch (IllegalArgumentException ex) {
                log.warn("Dropping unreadable participant set of call {}", callId, ex);
                run("delete presence of", callId, () -> redis.delete(key));
            }
        }

        List<UUID> ids = fromDatabase(callId);
        List<String> args = new ArrayList<>(ids.size() + 2);
        args.add(millis(rebuildTtl));
        args.add(MARKER);
        ids.forEach(id -> args.add(id.toString()));
        run("rebuild presence of", callId, () -> redis.execute(CREATE, List.of(key), args.toArray()));
        return ids;
    }

    public static String key(UUID callId) {
        return KEY_PREFIX + callId;
    }

    /** The order of the UUIDs' text, which is how people read them, unlike {@link UUID#compareTo}. */
    private static final Comparator<UUID> BY_TEXT = Comparator.comparing(UUID::toString);

    private List<UUID> fromDatabase(UUID callId) {
        return participants.findByCallIdAndLeftAtIsNullOrderByJoinedAtAsc(callId).stream()
                .map(CallParticipantEntity::getUserId)
                .sorted(BY_TEXT)
                .toList();
    }

    private static String millis(Duration duration) {
        return Long.toString(Math.max(1, duration.toMillis()));
    }

    private static void run(String what, UUID callId, Runnable command) {
        try {
            command.run();
        } catch (DataAccessException ex) {
            log.warn("Could not {} call {} in Redis", what, callId, ex);
        }
    }
}
