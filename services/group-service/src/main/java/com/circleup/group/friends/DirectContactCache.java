package com.circleup.group.friends;

import java.time.Duration;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * What decides whether one person may contact another, for a short time in Redis: the privacy settings of a
 * person and how two people stand to each other. Kept apart, so a change clears exactly one key.
 */
@Component
public class DirectContactCache {

    static final String PRIVACY_PREFIX = "circleup:contact:privacy:";
    static final String PAIR_PREFIX = "circleup:contact:pair:";
    private static final Logger log = LoggerFactory.getLogger(DirectContactCache.class);

    private final StringRedisTemplate redis;
    private final Duration ttl;

    public DirectContactCache(
            StringRedisTemplate redis,
            @Value("${circleup.friends.contact-cache-ttl:PT30S}") Duration ttl
    ) {
        this.redis = redis;
        this.ttl = ttl;
    }

    /** How two people stand to each other, in no direction. */
    record Pair(boolean blocked, boolean friends, boolean sharesGroup) {
    }

    Optional<PrivacySettings> privacy(UUID userId) {
        return read(PRIVACY_PREFIX + userId).map(raw -> {
            String[] parts = raw.split("\\|");
            return new PrivacySettings(ContactPolicy.valueOf(parts[0]), ContactPolicy.valueOf(parts[1]));
        });
    }

    void putPrivacy(UUID userId, PrivacySettings settings) {
        write(PRIVACY_PREFIX + userId, settings.dmPolicy() + "|" + settings.callPolicy());
    }

    Optional<Pair> pair(UUID one, UUID other) {
        return read(pairKey(one, other))
                .map(raw -> new Pair(raw.charAt(0) == '1', raw.charAt(1) == '1', raw.charAt(2) == '1'));
    }

    void putPair(UUID one, UUID other, Pair pair) {
        write(pairKey(one, other), bit(pair.blocked()) + bit(pair.friends()) + bit(pair.sharesGroup()));
    }

    /** Once the running transaction is stored, or now without one. */
    void clearPrivacy(UUID userId) {
        afterCommit(PRIVACY_PREFIX + userId);
    }

    /** Once the running transaction is stored, or now without one. */
    public void clearPair(UUID one, UUID other) {
        afterCommit(pairKey(one, other));
    }

    static String pairKey(UUID one, UUID other) {
        return PAIR_PREFIX + (one.compareTo(other) < 0 ? one + ":" + other : other + ":" + one);
    }

    private static String bit(boolean value) {
        return value ? "1" : "0";
    }

    private void afterCommit(String key) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            delete(key);
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                delete(key);
            }
        });
    }

    private Optional<String> read(String key) {
        try {
            return Optional.ofNullable(redis.opsForValue().get(key));
        } catch (DataAccessException ex) {
            log.warn("Could not read {} from Redis; asking the database", key, ex);
            return Optional.empty();
        }
    }

    private void write(String key, String value) {
        try {
            redis.opsForValue().set(key, value, ttl);
        } catch (DataAccessException ex) {
            log.warn("Could not keep {} in Redis", key, ex);
        }
    }

    private void delete(String key) {
        try {
            redis.delete(key);
        } catch (DataAccessException ex) {
            log.warn("Could not clear {} in Redis; it ends by itself after {}", key, ttl, ex);
        }
    }
}
