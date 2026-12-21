package com.circleup.group.rules;

import com.circleup.common.rules.RedisRulesCache;
import com.circleup.common.rules.RuleContext;
import com.circleup.common.rules.RuleScope;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import org.springframework.data.redis.core.Cursor;
import org.springframework.data.redis.core.ScanOptions;
import org.springframework.data.redis.core.StringRedisTemplate;

/**
 * Redis-backed {@link RulesCacheInvalidator} that evicts both the direct scope key via
 * {@link RedisRulesCache} and any composite {@code org}/{@code region} keys affected by the
 * updated scope.
 */
public class RedisRulesCacheInvalidator implements RulesCacheInvalidator {

    private static final int SCAN_BATCH_SIZE = 250;

    private final RedisRulesCache rulesCache;
    private final StringRedisTemplate redisTemplate;

    public RedisRulesCacheInvalidator(RedisRulesCache rulesCache, StringRedisTemplate redisTemplate) {
        this.rulesCache = Objects.requireNonNull(rulesCache, "rulesCache must not be null");
        this.redisTemplate = Objects.requireNonNull(redisTemplate, "redisTemplate must not be null");
    }

    @Override
    public void invalidateScope(RuleScope scope, String scopeId) {
        Objects.requireNonNull(scope, "scope must not be null");
        String prefix = rulesCache.getKeyPrefix();

        switch (scope) {
            case GLOBAL -> {
                rulesCache.invalidate(RuleContext.global());
                deleteByPattern(prefix + ":org:*");
            }
            case REGION -> {
                rulesCache.invalidate(RuleContext.forRegion(scopeId));
                deleteByPattern(prefix + ":org:*:region:" + encode(scopeId));
            }
            case ORG -> {
                rulesCache.invalidate(RuleContext.forOrg(scopeId));
                deleteByPattern(prefix + ":org:" + encode(scopeId) + ":region:*");
            }
        }
    }

    private void deleteByPattern(String pattern) {
        ScanOptions options = ScanOptions.scanOptions()
                .match(pattern)
                .count(SCAN_BATCH_SIZE)
                .build();
        List<String> keysToDelete = new ArrayList<>();
        try (Cursor<String> cursor = redisTemplate.scan(options)) {
            if (cursor == null) {
                return;
            }
            while (cursor.hasNext()) {
                keysToDelete.add(cursor.next());
            }
        }
        if (!keysToDelete.isEmpty()) {
            redisTemplate.delete(keysToDelete);
        }
    }

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }
}
