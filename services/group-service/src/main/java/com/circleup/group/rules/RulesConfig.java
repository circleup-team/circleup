package com.circleup.group.rules;

import com.circleup.common.error.GlobalExceptionHandler;
import com.circleup.common.rules.RedisRulesCache;
import com.circleup.common.rules.RuleResolver;
import com.circleup.common.rules.RuleSource;
import com.circleup.common.rules.RulesCache;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.data.redis.core.StringRedisTemplate;

/**
 * Wires shared {@code libs/common} rules resolution, Redis cache, and global error handling
 * components for the Group Service.
 */
@Configuration
@Import(GlobalExceptionHandler.class)
public class RulesConfig {

    @Bean
    public RedisRulesCache redisRulesCache(
            StringRedisTemplate redisTemplate,
            @Value("${circleup.rules.cache-ttl:PT15M}") Duration cacheTtl
    ) {
        return new RedisRulesCache(redisTemplate, cacheTtl);
    }

    @Bean
    public RuleSource dbRuleSource(RuleRepository ruleRepository) {
        return (scope, scopeId) -> ruleRepository.findRule(scope, scopeId).map(RuleEntity::getRules);
    }

    @Bean
    public RuleResolver ruleResolver(RuleSource dbRuleSource, RulesCache redisRulesCache) {
        return new RuleResolver(dbRuleSource, redisRulesCache);
    }

    @Bean
    public RulesCacheInvalidator rulesCacheInvalidator(
            RedisRulesCache redisRulesCache,
            StringRedisTemplate redisTemplate
    ) {
        return new RedisRulesCacheInvalidator(redisRulesCache, redisTemplate);
    }
}
