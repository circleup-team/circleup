package com.circleup.auth.service;

import com.circleup.auth.dto.UserSummaryDto;
import java.time.Duration;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * Redis cache for safe {@link UserSummaryDto} profiles stored under {@code auth:user:{id}}.
 *
 * <p>Never caches {@code UserEntity}, password hashes, or tokens, and invalidates entries after
 * transaction commit so rolled-back mutations never leave stale state.
 */
@Component
public class UserProfileCache {

    public static final String KEY_PREFIX = "auth:user:";
    private static final Logger log = LoggerFactory.getLogger(UserProfileCache.class);

    private final StringRedisTemplate redisTemplate;
    private final ObjectMapper objectMapper;
    private final Duration cacheTtl;

    public UserProfileCache(
            StringRedisTemplate redisTemplate,
            @Value("${circleup.auth.profile.cache-ttl:PT15M}") Duration cacheTtl
    ) {
        this.redisTemplate = Objects.requireNonNull(redisTemplate, "redisTemplate must not be null");
        this.cacheTtl = Objects.requireNonNull(cacheTtl, "cacheTtl must not be null");
        if (cacheTtl.isZero() || cacheTtl.isNegative()) {
            throw new IllegalArgumentException("circleup.auth.profile.cache-ttl must be positive");
        }
        this.objectMapper = JsonMapper.builder().build();
    }

    public static String cacheKey(UUID userId) {
        Objects.requireNonNull(userId, "userId must not be null");
        return KEY_PREFIX + userId;
    }

    public Optional<UserSummaryDto> get(UUID userId) {
        String key = cacheKey(userId);
        String payload = redisTemplate.opsForValue().get(key);
        if (payload == null || payload.isBlank()) {
            return Optional.empty();
        }
        try {
            UserSummaryDto cached = objectMapper.readValue(payload, UserSummaryDto.class);
            if (cached == null || !userId.equals(cached.id())) {
                evict(userId);
                return Optional.empty();
            }
            return Optional.of(cached);
        } catch (JacksonException ex) {
            log.warn("Failed to deserialize cached profile for key '{}'; evicting entry", key, ex);
            evict(userId);
            return Optional.empty();
        }
    }

    public void put(UserSummaryDto profile) {
        Objects.requireNonNull(profile, "profile must not be null");
        String key = cacheKey(profile.id());
        try {
            String json = objectMapper.writeValueAsString(profile);
            redisTemplate.opsForValue().set(key, json, cacheTtl);
        } catch (JacksonException ex) {
            log.warn("Failed to serialize profile for cache key '{}'; skipping cache write", key, ex);
        }
    }

    public void evict(UUID userId) {
        if (userId == null) {
            return;
        }
        redisTemplate.delete(cacheKey(userId));
    }

    /**
     * Evicts {@code auth:user:{id}} immediately when no transaction is active, or after commit
     * when called inside a Spring-managed transaction.
     */
    public void evictAfterCommit(UUID userId) {
        if (userId == null) {
            return;
        }
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    evict(userId);
                }
            });
            return;
        }
        evict(userId);
    }
}
