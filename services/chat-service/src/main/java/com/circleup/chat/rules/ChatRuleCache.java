package com.circleup.chat.rules;

import com.circleup.common.rules.RuleScope;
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
 * Redis cache of the rules set at each scope, under {@code chat:rules:<scope>:<scopeId>}.
 *
 * <p>Each scope is cached on its own and combined on read, so an admin update touches exactly one
 * key. A scope without a row is cached too, as {@link ChatRuleValues#NONE}.
 */
@Component
public class ChatRuleCache {

    private static final Logger log = LoggerFactory.getLogger(ChatRuleCache.class);

    private final StringRedisTemplate redis;
    private final JsonMapper jsonMapper;
    private final Duration ttl;

    public ChatRuleCache(
            StringRedisTemplate redis,
            JsonMapper jsonMapper,
            @Value("${circleup.chat.rules.cache-ttl}") Duration ttl
    ) {
        this.redis = redis;
        this.jsonMapper = jsonMapper;
        this.ttl = ttl;
    }

    public Optional<ChatRuleValues> get(RuleScope scope, String scopeId) {
        String key = key(scope, scopeId);
        String json = redis.opsForValue().get(key);
        if (json == null) {
            return Optional.empty();
        }
        try {
            return Optional.of(jsonMapper.readValue(json, ChatRuleValues.class));
        } catch (JacksonException ex) {
            log.warn("Dropping unreadable cached chat rules at '{}'", key, ex);
            redis.delete(key);
            return Optional.empty();
        }
    }

    /**
     * Caches values read from the database, unless the key is already set. An update may have
     * committed after the read, and its {@link #replace} must not be undone by the older values.
     */
    public void putIfAbsent(RuleScope scope, String scopeId, ChatRuleValues values) {
        redis.opsForValue().setIfAbsent(key(scope, scopeId), jsonMapper.writeValueAsString(values), ttl);
    }

    /** Caches values that an admin update has just committed. */
    public void replace(RuleScope scope, String scopeId, ChatRuleValues values) {
        redis.opsForValue().set(key(scope, scopeId), jsonMapper.writeValueAsString(values), ttl);
    }

    public static String key(RuleScope scope, String scopeId) {
        return "chat:rules:" + scope + ":" + scopeId;
    }
}
