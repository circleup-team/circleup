package com.circleup.chat.slowmode;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

/**
 * Tracks each member's last sent message timestamp per group in Redis ({@code chat:slowmode:<groupId>:<userId>})
 * so slow-mode cooldowns work across instances and adapt immediately when the owner changes {@code slowModeSeconds}.
 */
@Component
public class SlowModeTracker {

    private static final Logger log = LoggerFactory.getLogger(SlowModeTracker.class);

    private final StringRedisTemplate redis;
    private final Clock clock;
    private final ConcurrentHashMap<String, Instant> fallbackLastSent = new ConcurrentHashMap<>();

    @Autowired
    public SlowModeTracker(StringRedisTemplate redis, Clock clock) {
        this.redis = redis;
        this.clock = clock;
    }

    public SlowModeTracker(Clock clock) {
        this(null, clock);
    }

    public void markSent(UUID groupId, UUID userId, Instant sentAt, int slowModeSeconds) {
        if (groupId == null || userId == null || sentAt == null || slowModeSeconds <= 0) {
            return;
        }
        String key = key(groupId, userId);
        fallbackLastSent.put(key, sentAt);
        if (redis == null) {
            return;
        }
        try {
            Duration ttl = Duration.ofSeconds(Math.max(slowModeSeconds + 60L, 3600L));
            redis.opsForValue().set(key, Long.toString(sentAt.toEpochMilli()), ttl);
        } catch (RuntimeException ex) {
            log.warn("Could not write slow-mode timestamp in Redis for group {}", groupId, ex);
        }
    }

    public Optional<Instant> nextAllowedAt(UUID groupId, UUID userId, int slowModeSeconds) {
        if (groupId == null || userId == null || slowModeSeconds <= 0) {
            return Optional.empty();
        }
        Instant lastSent = readLastSent(groupId, userId);
        if (lastSent == null) {
            return Optional.empty();
        }
        Instant nextAllowed = lastSent.plusSeconds(slowModeSeconds);
        return nextAllowed.isAfter(clock.instant()) ? Optional.of(nextAllowed) : Optional.empty();
    }

    public long remainingSeconds(UUID groupId, UUID userId, int slowModeSeconds) {
        Optional<Instant> nextAllowed = nextAllowedAt(groupId, userId, slowModeSeconds);
        if (nextAllowed.isEmpty()) {
            return 0L;
        }
        long diffMs = nextAllowed.get().toEpochMilli() - clock.millis();
        if (diffMs <= 0L) {
            return 0L;
        }
        return (diffMs + 999L) / 1000L;
    }

    public void clearCooldown(UUID groupId, UUID userId) {
        String key = key(groupId, userId);
        fallbackLastSent.remove(key);
        if (redis == null) {
            return;
        }
        try {
            redis.delete(key);
        } catch (RuntimeException ex) {
            log.warn("Could not clear slow-mode cooldown in Redis for group {}", groupId, ex);
        }
    }

    private Instant readLastSent(UUID groupId, UUID userId) {
        String key = key(groupId, userId);
        if (redis != null) {
            try {
                String raw = redis.opsForValue().get(key);
                if (raw != null && !raw.isBlank()) {
                    return Instant.ofEpochMilli(Long.parseLong(raw.trim()));
                }
                return null;
            } catch (RuntimeException ex) {
                log.warn("Could not read slow-mode timestamp from Redis for group {}", groupId, ex);
            }
        }
        return fallbackLastSent.get(key);
    }

    static String key(UUID groupId, UUID userId) {
        return "chat:slowmode:" + groupId + ":" + userId;
    }
}
