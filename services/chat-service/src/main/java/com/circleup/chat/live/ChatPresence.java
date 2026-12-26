package com.circleup.chat.live;

import java.time.Clock;
import java.time.Duration;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

/**
 * Who has a group's chat open right now, across all Chat Service instances: the Redis sorted set
 * {@code chat:presence:<groupId>} holds one {@code <userId>:<connectionId>} per open connection,
 * scored with the time it lapses. {@link ChatPresenceRefresher} renews the open ones, so a
 * connection lost with its instance drops out after {@code ttl}.
 */
@Component
public class ChatPresence {

    private static final Logger log = LoggerFactory.getLogger(ChatPresence.class);

    private final StringRedisTemplate redis;
    private final Clock clock;
    private final Duration ttl;

    public ChatPresence(
            StringRedisTemplate redis,
            Clock clock,
            @Value("${circleup.chat.presence.ttl:PT60S}") Duration ttl
    ) {
        this.redis = redis;
        this.clock = clock;
        this.ttl = ttl;
    }

    /** Records (or renews) that the connection has the group's chat open. */
    public void join(UUID groupId, UUID userId, String connectionId) {
        String key = key(groupId);
        try {
            redis.opsForZSet().add(key, member(userId, connectionId), clock.millis() + ttl.toMillis());
            redis.expire(key, ttl);
        } catch (RuntimeException ex) {
            log.warn("Could not record chat presence in group {}", groupId, ex);
        }
    }

    public void leave(UUID groupId, UUID userId, String connectionId) {
        try {
            redis.opsForZSet().remove(key(groupId), member(userId, connectionId));
        } catch (RuntimeException ex) {
            log.warn("Could not clear chat presence in group {}", groupId, ex);
        }
    }

    /**
     * Members with the chat open on any instance. Empty when Redis cannot answer, so then every
     * member counts as away and gets notified.
     */
    public Set<UUID> onlineUserIds(UUID groupId) {
        String key = key(groupId);
        long now = clock.millis();
        Set<UUID> online = new HashSet<>();
        try {
            redis.opsForZSet().removeRangeByScore(key, Double.NEGATIVE_INFINITY, now);
            Set<String> members = redis.opsForZSet().rangeByScore(key, now, Double.POSITIVE_INFINITY);
            if (members != null) {
                for (String member : members) {
                    int colon = member.indexOf(':');
                    if (colon > 0) {
                        online.add(UUID.fromString(member.substring(0, colon)));
                    }
                }
            }
        } catch (RuntimeException ex) {
            log.warn("Could not read chat presence of group {}", groupId, ex);
            return Set.of();
        }
        return online;
    }

    static String key(UUID groupId) {
        return "chat:presence:" + groupId;
    }

    private static String member(UUID userId, String connectionId) {
        return userId + ":" + connectionId;
    }
}
