package com.circleup.auth.service;

import java.time.Duration;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

/**
 * Manages Redis-backed access-token revocation ({@code auth:blacklist:{jti}}, and
 * {@code auth:session-ended:{sessionId}} for every token of a signed-out device) and
 * login failure lockout counters ({@code auth:login-fail:{email}}).
 */
@Service
public class AuthRedisSecurityStore {

    public static final String BLACKLIST_PREFIX = "auth:blacklist:";
    public static final String SESSION_ENDED_PREFIX = "auth:session-ended:";
    public static final String LOGIN_FAIL_PREFIX = "auth:login-fail:";
    public static final int MAX_FAILED_ATTEMPTS = 5;
    public static final Duration LOCKOUT_DURATION = Duration.ofMinutes(15);

    private final StringRedisTemplate redisTemplate;

    public AuthRedisSecurityStore(StringRedisTemplate redisTemplate) {
        this.redisTemplate = Objects.requireNonNull(redisTemplate, "redisTemplate must not be null");
    }

    public void blacklistAccessToken(String jti, Instant expiresAt, Instant now) {
        if (jti == null || jti.isBlank() || expiresAt == null || now == null) {
            return;
        }
        Duration remaining = Duration.between(now, expiresAt);
        if (remaining.isZero() || remaining.isNegative()) {
            return;
        }
        redisTemplate.opsForValue().set(BLACKLIST_PREFIX + jti.trim(), "1", remaining);
    }

    public boolean isAccessTokenBlacklisted(String jti) {
        if (jti == null || jti.isBlank()) {
            return false;
        }
        return Boolean.TRUE.equals(redisTemplate.hasKey(BLACKLIST_PREFIX + jti.trim()));
    }

    /** Kept for as long as an access token issued to the session just now can live. */
    public void endSession(UUID sessionId, long accessTokenSeconds) {
        redisTemplate.opsForValue().set(SESSION_ENDED_PREFIX + sessionId, "1", Duration.ofSeconds(accessTokenSeconds));
    }

    public boolean isSessionEnded(String sessionId) {
        if (sessionId == null || sessionId.isBlank()) {
            return false; // Issued before sessions were kept.
        }
        return Boolean.TRUE.equals(redisTemplate.hasKey(SESSION_ENDED_PREFIX + sessionId.trim()));
    }

    public boolean isLoginLocked(String normalizedEmail) {
        if (normalizedEmail == null || normalizedEmail.isBlank()) {
            return false;
        }
        String raw = redisTemplate.opsForValue().get(LOGIN_FAIL_PREFIX + normalizedEmail);
        if (raw == null || raw.isBlank()) {
            return false;
        }
        try {
            return Integer.parseInt(raw.trim()) >= MAX_FAILED_ATTEMPTS;
        } catch (NumberFormatException ex) {
            return false;
        }
    }

    public long recordFailedLoginAttempt(String normalizedEmail) {
        String key = LOGIN_FAIL_PREFIX + normalizedEmail;
        Long count = redisTemplate.opsForValue().increment(key);
        redisTemplate.expire(key, LOCKOUT_DURATION);
        return count != null ? count : 1L;
    }

    public void clearFailedLoginAttempts(String normalizedEmail) {
        if (normalizedEmail == null || normalizedEmail.isBlank()) {
            return;
        }
        redisTemplate.delete(LOGIN_FAIL_PREFIX + normalizedEmail);
    }
}

