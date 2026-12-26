package com.circleup.chat.messages;

import java.time.Clock;
import java.time.Duration;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

/**
 * Counts the messages each member sends to each group per clock minute, in Redis under
 * {@code chat:rate:<groupId>:<userId>:<minute>}, for R-CHAT-3.
 */
@Component
public class SendRateLimiter {

    private static final Logger log = LoggerFactory.getLogger(SendRateLimiter.class);
    /** Longer than the minute counted, so the key outlives it on every instance. */
    private static final Duration KEY_TTL = Duration.ofMinutes(2);

    private final StringRedisTemplate redis;
    private final Clock clock;

    public SendRateLimiter(StringRedisTemplate redis, Clock clock) {
        this.redis = redis;
        this.clock = clock;
    }

    /**
     * Counts one more message and says whether it is within {@code maxPerMinute}. When Redis cannot
     * be reached the message is allowed: chat keeps working, only without the limit.
     */
    public boolean tryAcquire(UUID groupId, UUID userId, int maxPerMinute) {
        String key = key(groupId, userId, clock.millis() / 60_000);
        try {
            Long count = redis.opsForValue().increment(key);
            if (count != null && count == 1) {
                redis.expire(key, KEY_TTL);
            }
            return count == null || count <= maxPerMinute;
        } catch (RuntimeException ex) {
            log.warn("Could not count chat messages in Redis; allowing the message", ex);
            return true;
        }
    }

    static String key(UUID groupId, UUID userId, long minute) {
        return "chat:rate:" + groupId + ":" + userId + ":" + minute;
    }
}
