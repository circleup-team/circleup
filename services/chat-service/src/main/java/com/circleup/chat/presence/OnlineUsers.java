package com.circleup.chat.presence;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

/**
 * Who has CircleUp open right now and when the others last had it, in Redis. A user is online while
 * they have a {@code /ws/chat} connection: {@code chat:online:<userId>} lapses after {@code ttl}
 * unless it is renewed, so a connection lost with its instance does not stay online, and
 * {@code chat:last-seen:<userId>} keeps the time of the last renewal.
 *
 * <p>Not to be confused with {@link com.circleup.chat.live.ChatPresence}, which says who has one
 * group's chat open and so needs no notification about it.
 */
@Component
public class OnlineUsers {

    private static final Logger log = LoggerFactory.getLogger(OnlineUsers.class);
    /** After this long without a visit, "last seen" is forgotten. */
    private static final Duration LAST_SEEN_TTL = Duration.ofDays(90);

    private final StringRedisTemplate redis;
    private final Clock clock;
    private final Duration ttl;
    private final boolean enabled;

    public OnlineUsers(
            StringRedisTemplate redis,
            Clock clock,
            @Value("${circleup.chat.presence.ttl:PT60S}") Duration ttl,
            @Value("${FEATURE_PRESENCE:true}") boolean enabled
    ) {
        this.redis = redis;
        this.clock = clock;
        this.ttl = ttl;
        this.enabled = enabled;
    }

    public boolean isEnabled() {
        return enabled;
    }

    /** The user has a connection open: call when it opens and again well within the TTL. */
    public void seen(UUID userId) {
        if (!enabled) {
            return;
        }
        try {
            redis.opsForValue().set(onlineKey(userId), "1", ttl);
            redis.opsForValue().set(lastSeenKey(userId), String.valueOf(clock.millis()), LAST_SEEN_TTL);
        } catch (RuntimeException ex) {
            log.warn("Could not record that a user is online", ex);
        }
    }

    /**
     * The user's last connection on this instance closed. If they are still connected to another one,
     * its next renewal shows them online again.
     */
    public void gone(UUID userId) {
        if (!enabled) {
            return;
        }
        try {
            redis.opsForValue().set(lastSeenKey(userId), String.valueOf(clock.millis()), LAST_SEEN_TTL);
            redis.delete(onlineKey(userId));
        } catch (RuntimeException ex) {
            log.warn("Could not record that a user went offline", ex);
        }
    }

    /** One entry per user, in the same order. Everyone is offline when Redis cannot answer. */
    public List<UserPresence> of(List<UUID> userIds) {
        if (userIds.isEmpty()) {
            return List.of();
        }
        List<String> keys = new ArrayList<>(userIds.size() * 2);
        userIds.forEach(id -> keys.add(onlineKey(id)));
        userIds.forEach(id -> keys.add(lastSeenKey(id)));
        List<String> values = null;
        try {
            values = redis.opsForValue().multiGet(keys);
        } catch (RuntimeException ex) {
            log.warn("Could not read who is online", ex);
        }
        List<UserPresence> result = new ArrayList<>(userIds.size());
        for (int i = 0; i < userIds.size(); i++) {
            String online = values == null ? null : values.get(i);
            String lastSeen = values == null ? null : values.get(userIds.size() + i);
            result.add(new UserPresence(userIds.get(i), online != null,
                    lastSeen == null ? null : Instant.ofEpochMilli(Long.parseLong(lastSeen)), false));
        }
        return result;
    }

    static String onlineKey(UUID userId) {
        return "chat:online:" + userId;
    }

    static String lastSeenKey(UUID userId) {
        return "chat:last-seen:" + userId;
    }

    /**
     * @param lastSeenAt null if they have not been seen in the last 90 days
     * @param hidden     they show it to nobody: {@code online} and {@code lastSeenAt} then say nothing
     */
    public record UserPresence(UUID userId, boolean online, Instant lastSeenAt, boolean hidden) {

        static UserPresence hidden(UUID userId) {
            return new UserPresence(userId, false, null, true);
        }
    }
}
