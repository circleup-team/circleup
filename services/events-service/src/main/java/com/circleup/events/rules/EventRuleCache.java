package com.circleup.events.rules;

import com.circleup.common.rules.RuleScope;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

/**
 * Redis cache of the rules set at each scope, under {@code circleup:events:rules:<scope>:<scopeId>}.
 *
 * <p>Each scope is cached on its own and combined on read, so an admin update touches exactly one
 * key. A scope without a row is cached too, as {@link EventRuleValues#NONE}.
 */
@Component
public class EventRuleCache {

    public static final String KEY_PREFIX = "circleup:events:rules:";

    private static final Logger log = LoggerFactory.getLogger(EventRuleCache.class);

    private final StringRedisTemplate redis;
    private final JsonMapper jsonMapper;
    private final Duration ttl;

    public EventRuleCache(
            StringRedisTemplate redis,
            JsonMapper jsonMapper,
            @Value("${circleup.events.rules.cache-ttl}") Duration ttl
    ) {
        this.redis = redis;
        this.jsonMapper = jsonMapper;
        this.ttl = ttl;
    }

    public Optional<EventRuleValues> get(RuleScope scope, String scopeId) {
        String key = key(scope, scopeId);
        String json = redis.opsForValue().get(key);
        if (json == null) {
            return Optional.empty();
        }
        try {
            return Optional.of(jsonMapper.readValue(json, EventRuleValues.class));
        } catch (JacksonException ex) {
            log.warn("Dropping unreadable cached event rules at '{}'", key, ex);
            redis.delete(key);
            return Optional.empty();
        }
    }

    /**
     * Caches values read from the database, unless the key is already set. An update may have
     * committed after the read, and its {@link #replace} must not be undone by the older values.
     */
    public void putIfAbsent(RuleScope scope, String scopeId, EventRuleValues values) {
        redis.opsForValue().setIfAbsent(key(scope, scopeId), jsonMapper.writeValueAsString(values), ttl);
    }

    /** Caches values that an admin update has just committed. */
    public void replace(RuleScope scope, String scopeId, EventRuleValues values) {
        redis.opsForValue().set(key(scope, scopeId), jsonMapper.writeValueAsString(values), ttl);
    }

    /** The scope ID is URL-encoded, so one with a colon or a space cannot clash with another key. */
    public static String key(RuleScope scope, String scopeId) {
        return KEY_PREFIX + scope + ":" + URLEncoder.encode(scopeId, StandardCharsets.UTF_8);
    }
}
