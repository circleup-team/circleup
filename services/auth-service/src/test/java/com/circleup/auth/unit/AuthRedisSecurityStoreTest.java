package com.circleup.auth.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import com.circleup.auth.service.AuthRedisSecurityStore;
import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;

class AuthRedisSecurityStoreTest {

    private StringRedisTemplate redisTemplate;
    @SuppressWarnings("unchecked")
    private ValueOperations<String, String> valueOperations;
    private AuthRedisSecurityStore store;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        redisTemplate = mock(StringRedisTemplate.class);
        valueOperations = mock(ValueOperations.class);
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        store = new AuthRedisSecurityStore(redisTemplate);
    }

    @Test
    void blacklistAccessTokenStoresFlagWithExactRemainingTtl() {
        Instant now = Instant.parse("2026-12-21T10:00:00Z");
        Instant expiresAt = now.plusSeconds(125);

        store.blacklistAccessToken("  jti-123  ", expiresAt, now);

        verify(valueOperations).set("auth:blacklist:jti-123", "1", Duration.ofSeconds(125));
    }

    @Test
    void blacklistAccessTokenSkipsZeroNegativeAndBlankInputs() {
        Instant now = Instant.parse("2026-12-21T10:00:00Z");

        store.blacklistAccessToken("jti-zero", now, now);
        store.blacklistAccessToken("jti-expired", now.minusSeconds(1), now);
        store.blacklistAccessToken("   ", now.plusSeconds(60), now);
        store.blacklistAccessToken(null, now.plusSeconds(60), now);
        store.blacklistAccessToken("jti-null-exp", null, now);
        store.blacklistAccessToken("jti-null-now", now.plusSeconds(60), null);

        verifyNoInteractions(valueOperations);
    }

    @Test
    void isAccessTokenBlacklistedFailsClosedWhenRedisThrows() {
        when(redisTemplate.hasKey("auth:blacklist:jti-outage"))
                .thenThrow(new RedisConnectionFailureException("Redis unavailable"));

        assertThatThrownBy(() -> store.isAccessTokenBlacklisted("jti-outage"))
                .isInstanceOf(RedisConnectionFailureException.class);
    }

    @Test
    void isAccessTokenBlacklistedChecksTrimmedKeyAndHandlesBlankInput() {
        when(redisTemplate.hasKey("auth:blacklist:jti-revoked")).thenReturn(true);
        when(redisTemplate.hasKey("auth:blacklist:jti-active")).thenReturn(false);

        assertThat(store.isAccessTokenBlacklisted(" jti-revoked ")).isTrue();
        assertThat(store.isAccessTokenBlacklisted("jti-active")).isFalse();
        assertThat(store.isAccessTokenBlacklisted(" ")).isFalse();
        verify(redisTemplate, never()).hasKey("auth:blacklist:");
    }

    @Test
    void recordFailedLoginAttemptIncrementsCounterAndSets15MinuteTtl() {
        when(valueOperations.increment("auth:login-fail:user@example.com")).thenReturn(3L);

        long count = store.recordFailedLoginAttempt("user@example.com");

        assertThat(count).isEqualTo(3L);
        verify(valueOperations).increment("auth:login-fail:user@example.com");
        verify(redisTemplate).expire("auth:login-fail:user@example.com", Duration.ofMinutes(15));
    }

    @Test
    void isLoginLockedReflectsThresholdExpiryAndInvalidValues() {
        when(valueOperations.get("auth:login-fail:four@example.com")).thenReturn("4");
        when(valueOperations.get("auth:login-fail:five@example.com")).thenReturn("5");
        when(valueOperations.get("auth:login-fail:expired@example.com")).thenReturn(null);
        when(valueOperations.get("auth:login-fail:corrupt@example.com")).thenReturn("not-a-number");

        assertThat(store.isLoginLocked("four@example.com")).isFalse();
        assertThat(store.isLoginLocked("five@example.com")).isTrue();
        assertThat(store.isLoginLocked("expired@example.com")).isFalse();
        assertThat(store.isLoginLocked("corrupt@example.com")).isFalse();
        assertThat(store.isLoginLocked(" ")).isFalse();
    }

    @Test
    void clearFailedLoginAttemptsDeletesRedisKey() {
        store.clearFailedLoginAttempts("user@example.com");
        store.clearFailedLoginAttempts(" ");

        verify(redisTemplate).delete("auth:login-fail:user@example.com");
        verifyNoMoreInteractions(redisTemplate);
    }
}
