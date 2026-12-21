package com.circleup.group.rules;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.common.rules.RedisRulesCache;
import com.circleup.common.rules.RuleContext;
import com.circleup.common.rules.RuleScope;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.Cursor;
import org.springframework.data.redis.core.ScanOptions;
import org.springframework.data.redis.core.StringRedisTemplate;

class RedisRulesCacheInvalidatorTest {

    private RedisRulesCache rulesCache;
    private StringRedisTemplate redisTemplate;
    private RedisRulesCacheInvalidator invalidator;

    @BeforeEach
    void setUp() {
        rulesCache = mock(RedisRulesCache.class);
        redisTemplate = mock(StringRedisTemplate.class);
        when(rulesCache.getKeyPrefix()).thenReturn(RedisRulesCache.DEFAULT_KEY_PREFIX);

        invalidator = new RedisRulesCacheInvalidator(rulesCache, redisTemplate);
    }

    @Test
    void invalidateGlobalEvictsDirectKeyAndAllCompositeKeys() {
        Cursor<String> cursor = mockCursor(List.of(
                "circleup:rules:org:org-1:region:EU",
                "circleup:rules:org:_:region:US"
        ));
        when(redisTemplate.scan(any(ScanOptions.class))).thenReturn(cursor);

        invalidator.invalidateScope(RuleScope.GLOBAL, null);

        verify(rulesCache).invalidate(RuleContext.global());
        verify(redisTemplate).delete(List.of(
                "circleup:rules:org:org-1:region:EU",
                "circleup:rules:org:_:region:US"
        ));
    }

    @Test
    void invalidateRegionEvictsRegionKeyAndMatchingOrgRegionKeys() {
        Cursor<String> cursor = mockCursor(List.of("circleup:rules:org:org-1:region:EU"));
        when(redisTemplate.scan(any(ScanOptions.class))).thenReturn(cursor);

        invalidator.invalidateScope(RuleScope.REGION, "EU");

        verify(rulesCache).invalidate(RuleContext.forRegion("EU"));
        verify(redisTemplate).delete(List.of("circleup:rules:org:org-1:region:EU"));
    }

    @Test
    void invalidateOrgEvictsOrgKeyAndMatchingOrgRegionKeys() {
        Cursor<String> cursor = mockCursor(List.of("circleup:rules:org:org-1:region:IN"));
        when(redisTemplate.scan(any(ScanOptions.class))).thenReturn(cursor);

        invalidator.invalidateScope(RuleScope.ORG, "org-1");

        verify(rulesCache).invalidate(RuleContext.forOrg("org-1"));
        verify(redisTemplate).delete(List.of("circleup:rules:org:org-1:region:IN"));
    }

    @SuppressWarnings("unchecked")
    private static Cursor<String> mockCursor(List<String> keys) {
        Cursor<String> cursor = mock(Cursor.class);
        var iterator = keys.iterator();
        when(cursor.hasNext()).thenAnswer(inv -> iterator.hasNext());
        when(cursor.next()).thenAnswer(inv -> iterator.next());
        return cursor;
    }
}
