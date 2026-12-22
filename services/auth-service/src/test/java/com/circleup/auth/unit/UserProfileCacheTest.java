package com.circleup.auth.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.auth.dto.UserSummaryDto;
import com.circleup.auth.entity.UserRole;
import com.circleup.auth.entity.UserStatus;
import com.circleup.auth.service.UserProfileCache;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;

class UserProfileCacheTest {

    private StringRedisTemplate redisTemplate;
    @SuppressWarnings("unchecked")
    private ValueOperations<String, String> valueOperations;
    private UserProfileCache cache;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        redisTemplate = mock(StringRedisTemplate.class);
        valueOperations = mock(ValueOperations.class);
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        cache = new UserProfileCache(redisTemplate, Duration.ofMinutes(15));
    }

    @Test
    void storesAndReadsSafeUserSummaryWithConfiguredTtl() {
        UUID userId = UUID.fromString("11111111-1111-4111-8111-111111111111");
        UserSummaryDto dto = new UserSummaryDto(
                userId,
                "Alice",
                "alice@example.com",
                "+919876543210",
                "in-south",
                "org-1",
                UserRole.USER,
                UserStatus.ACTIVE,
                "https://cdn.example.com/a.png",
                Instant.parse("2026-12-22T00:00:00Z")
        );

        cache.put(dto);

        ArgumentCaptor<String> jsonCaptor = ArgumentCaptor.forClass(String.class);
        verify(valueOperations).set(eq("auth:user:" + userId), jsonCaptor.capture(), eq(Duration.ofMinutes(15)));
        String storedJson = jsonCaptor.getValue();
        assertThat(storedJson).doesNotContain("passwordHash");
        assertThat(storedJson).doesNotContain("password");
        assertThat(storedJson).doesNotContain("refreshToken");

        when(valueOperations.get("auth:user:" + userId)).thenReturn(storedJson);
        assertThat(cache.get(userId)).contains(dto);
    }

    @Test
    void evictsCorruptOrMismatchedCacheEntries() {
        UUID userId = UUID.fromString("22222222-2222-4222-8222-222222222222");
        when(valueOperations.get("auth:user:" + userId)).thenReturn("{not-json");

        assertThat(cache.get(userId)).isEmpty();
        verify(redisTemplate).delete("auth:user:" + userId);
    }

    @Test
    void rejectsNonPositiveCacheTtl() {
        assertThatThrownBy(() -> new UserProfileCache(redisTemplate, Duration.ZERO))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
