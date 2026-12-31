package com.circleup.group.friends;

import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.stereotype.Component;

/** Counts the friend requests of each user in Redis; the hour starts with the first one. */
@Component
public class FriendRequestLimiter {

    static final String KEY_PREFIX = "circleup:friend-requests:";
    private static final Duration WINDOW = Duration.ofHours(1);
    private static final Logger log = LoggerFactory.getLogger(FriendRequestLimiter.class);

    /** In one step, so that a counter never stays without an end. */
    private static final RedisScript<Long> COUNT = new DefaultRedisScript<>("""
            local count = redis.call('INCR', KEYS[1])
            if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
            return count""", Long.class);

    private final StringRedisTemplate redis;
    private final int perHour;

    public FriendRequestLimiter(
            StringRedisTemplate redis,
            @Value("${circleup.friends.requests-per-hour:20}") int perHour
    ) {
        this.redis = redis;
        this.perHour = perHour;
    }

    /** Counts one more and says whether it is within the limit. Without Redis it is allowed. */
    public boolean tryAcquire(UUID userId) {
        try {
            Long count = redis.execute(COUNT, List.of(KEY_PREFIX + userId), Long.toString(WINDOW.toMillis()));
            return count == null || count <= perHour;
        } catch (DataAccessException ex) {
            log.warn("Could not count friend requests in Redis; allowing the request", ex);
            return true;
        }
    }
}
