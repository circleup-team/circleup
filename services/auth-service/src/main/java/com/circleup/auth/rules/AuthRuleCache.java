package com.circleup.auth.rules;

import com.circleup.common.rules.RuleContext;
import com.circleup.common.rules.RuleResolver;
import com.circleup.common.rules.RuleScope;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.HashSet;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.atomic.AtomicLong;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.Cursor;
import org.springframework.data.redis.core.ScanOptions;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * Coordinates Redis caching for Auth Service effective rules under {@code auth:rules:<scope>:<scopeId>}
 * alongside {@link RuleResolver}'s {@link com.circleup.common.rules.RedisRulesCache} entries.
 *
 * <p>Uses per-context key isolation (distinguishing same-org users across different regions),
 * pattern-based eviction of direct and inherited entries on admin updates, and a monotonic epoch
 * token ({@code auth:rules-version} + local counter) so concurrent stale reads cannot overwrite
 * newly committed rules.
 */
@Component
public class AuthRuleCache {

    private static final Logger log = LoggerFactory.getLogger(AuthRuleCache.class);
    private static final String PREFIX = "auth:rules";
    private static final String VERSION_KEY = "auth:rules-version";

    private final StringRedisTemplate redisTemplate;
    private final RuleResolver ruleResolver;
    private final ObjectMapper objectMapper;
    private final Duration cacheTtl;
    private final AtomicLong localEpoch = new AtomicLong(0L);

    public AuthRuleCache(
            StringRedisTemplate redisTemplate,
            RuleResolver ruleResolver,
            @Value("${circleup.auth.rules.cache-ttl:PT15M}") Duration cacheTtl
    ) {
        this.redisTemplate = Objects.requireNonNull(redisTemplate, "redisTemplate must not be null");
        this.ruleResolver = Objects.requireNonNull(ruleResolver, "ruleResolver must not be null");
        this.objectMapper = JsonMapper.builder().build();
        this.cacheTtl = Objects.requireNonNull(cacheTtl, "cacheTtl must not be null");
    }

    /**
     * Captures the current cache invalidation epoch token before reading from the database.
     */
    public String currentEpochToken() {
        String redisVersion = redisTemplate.opsForValue().get(VERSION_KEY);
        long remote = 0L;
        if (redisVersion != null && !redisVersion.isBlank()) {
            try {
                remote = Long.parseLong(redisVersion.trim());
            } catch (NumberFormatException ignored) {
                remote = 0L;
            }
        }
        return remote + ":" + localEpoch.get();
    }

    /**
     * Reads cached effective Auth rules for the caller's {@code (orgId, region)} context.
     */
    public Optional<EffectiveAuthRulesResponse> getEffective(String orgId, String region) {
        String key = buildEffectiveScopeKey(orgId, region);
        String payload = redisTemplate.opsForValue().get(key);
        if (payload == null || payload.isBlank()) {
            return Optional.empty();
        }
        try {
            EffectiveAuthRulesResponse cached = objectMapper.readValue(payload, EffectiveAuthRulesResponse.class);
            if (!Objects.equals(cached.orgId(), orgId) || !Objects.equals(cached.region(), region)) {
                return Optional.empty();
            }
            return Optional.of(cached);
        } catch (JacksonException ex) {
            log.warn("Failed to deserialize cached auth rules for key '{}', treating as cache miss", key, ex);
            return Optional.empty();
        }
    }

    /**
     * Stores resolved effective Auth rules only if no invalidation occurred since {@code readEpochToken}.
     *
     * @return {@code true} if cached, {@code false} if skipped due to a concurrent invalidation
     */
    public boolean putEffectiveIfUnchanged(EffectiveAuthRulesResponse response, String readEpochToken) {
        Objects.requireNonNull(response, "response must not be null");
        if (!Objects.equals(readEpochToken, currentEpochToken())) {
            evictContextOnly(response.orgId(), response.region());
            return false;
        }
        String key = buildEffectiveScopeKey(response.orgId(), response.region());
        try {
            String json = objectMapper.writeValueAsString(response);
            redisTemplate.opsForValue().set(key, json, cacheTtl);
        } catch (JacksonException ex) {
            throw new IllegalStateException("Failed to serialize effective auth rules for key '" + key + "'", ex);
        }
        if (!Objects.equals(readEpochToken, currentEpochToken())) {
            evictContextOnly(response.orgId(), response.region());
            return false;
        }
        return true;
    }

    /**
     * Evicts any direct context entry written by {@link RuleResolver} when a concurrent write raced.
     */
    public void evictContextOnly(String orgId, String region) {
        ruleResolver.invalidate(RuleContext.of(orgId, region));
        redisTemplate.delete(buildEffectiveScopeKey(orgId, region));
    }

    /**
     * Advances the invalidation epoch and evicts the modified scope plus every inherited cache entry.
     */
    public void invalidateForScope(RuleScope scope, String scopeId) {
        Objects.requireNonNull(scope, "scope must not be null");
        localEpoch.incrementAndGet();
        redisTemplate.opsForValue().increment(VERSION_KEY);

        switch (scope) {
            case GLOBAL -> {
                ruleResolver.invalidate(RuleContext.global());
                deleteByPattern(PREFIX + ":*");
            }
            case REGION -> {
                String encodedRegion = encodeSegment(scopeId);
                ruleResolver.invalidate(RuleContext.forRegion(scopeId));
                redisTemplate.delete(buildScopeKey(RuleScope.REGION, scopeId));
                deleteByPattern(PREFIX + ":ORG:*:REGION:" + encodedRegion);
                deleteByPattern(PREFIX + ":org:*:region:" + encodedRegion);
            }
            case ORG -> {
                String encodedOrg = encodeSegment(scopeId);
                ruleResolver.invalidate(RuleContext.forOrg(scopeId));
                redisTemplate.delete(buildScopeKey(RuleScope.ORG, scopeId));
                deleteByPattern(PREFIX + ":ORG:" + encodedOrg + ":REGION:*");
                deleteByPattern(PREFIX + ":org:" + encodedOrg + ":region:*");
            }
        }
    }

    /**
     * Builds deterministic Redis keys under {@code auth:rules:<scope>:<scopeId>} while preserving
     * per-region isolation when an organization has users in multiple regions.
     */
    public static String buildEffectiveScopeKey(String orgId, String region) {
        boolean hasOrg = orgId != null && !orgId.isBlank();
        boolean hasRegion = region != null && !region.isBlank();
        if (hasOrg && hasRegion) {
            return PREFIX + ":ORG:" + encodeSegment(orgId.trim()) + ":REGION:" + encodeSegment(region.trim());
        }
        if (hasOrg) {
            return buildScopeKey(RuleScope.ORG, orgId.trim());
        }
        if (hasRegion) {
            return buildScopeKey(RuleScope.REGION, region.trim());
        }
        return buildScopeKey(RuleScope.GLOBAL, AuthRuleSource.GLOBAL_SCOPE_ID);
    }

    public static String buildScopeKey(RuleScope scope, String scopeId) {
        String normalizedId = (scope == RuleScope.GLOBAL)
                ? AuthRuleSource.GLOBAL_SCOPE_ID
                : encodeSegment(scopeId.trim());
        return PREFIX + ":" + scope.name() + ":" + normalizedId;
    }

    private void deleteByPattern(String pattern) {
        Set<String> keysToDelete = new HashSet<>();
        ScanOptions options = ScanOptions.scanOptions().match(pattern).count(200).build();
        try (Cursor<String> cursor = redisTemplate.scan(options)) {
            while (cursor.hasNext()) {
                keysToDelete.add(cursor.next());
            }
        }
        if (!keysToDelete.isEmpty()) {
            redisTemplate.delete(keysToDelete);
        }
    }

    private static String encodeSegment(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }
}
