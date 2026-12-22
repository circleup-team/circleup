package com.circleup.location.rules;

import com.circleup.common.rules.RuleScope;
import java.time.Duration;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

@Component
public class LocationRuleCache {
    private static final Logger log = LoggerFactory.getLogger(LocationRuleCache.class);
    private final StringRedisTemplate redis;
    private final ObjectMapper json;
    private final Duration ttl;

    public LocationRuleCache(StringRedisTemplate redis, ObjectMapper json,
                             @Value("${circleup.location.rules.cache-ttl:PT15M}") Duration ttl) {
        if (ttl.isZero() || ttl.isNegative()) {
            throw new IllegalArgumentException("Rules TTL must be positive");
        }
        this.redis = redis;
        this.json = json;
        this.ttl = ttl;
    }

    static String key(RuleScope scope, String id) {
        return "location:rules:" + scope.name() + ":" + id;
    }

    Optional<LocationRuleValues> get(RuleScope scope, String id) {
        String raw;
        try {
            raw = redis.opsForValue().get(key(scope, id));
        } catch (DataAccessException ex) {
            log.warn("Location rules cache read failed for {}, using database", scope);
            return Optional.empty();
        }
        if (raw == null) {
            return Optional.empty();
        }
        try {
            LocationRuleValues values = json.readValue(raw, LocationRuleValues.class);
            if (values != null) {
                values.validate(scope == RuleScope.GLOBAL);
            }
            return Optional.ofNullable(values);
        } catch (JacksonException | IllegalArgumentException ex) {
            return Optional.empty(); // Refill under the database lock.
        }
    }

    void put(RuleScope scope, String id, LocationRuleValues values) {
        try {
            redis.opsForValue().set(key(scope, id), json.writeValueAsString(values), ttl);
        } catch (DataAccessException ex) {
            log.warn("Location rules cache fill failed for {}", scope);
        }
    }

    void invalidate(RuleScope scope, String id) {
        redis.delete(key(scope, id));
    }
}
