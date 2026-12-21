package com.circleup.auth.config;

import com.circleup.auth.rules.AuthRuleSource;
import com.circleup.common.rules.RedisRulesCache;
import com.circleup.common.rules.RuleResolver;
import com.circleup.common.rules.RuleSet;
import java.time.Clock;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.core.StringRedisTemplate;
import tools.jackson.databind.json.JsonMapper;

/**
 * Wires Person A's shared {@link RuleResolver} and {@link RedisRulesCache} for Auth rules
 * using the {@code auth:rules} Redis prefix.
 */
@Configuration
public class AuthRulesConfig {

    public static final String RULES_KEY_PREFIX = "auth:rules";

    @Bean
    public Clock authClock() {
        return Clock.systemUTC();
    }

    @Bean
    public RedisRulesCache authRedisRulesCache(
            StringRedisTemplate redisTemplate,
            @Value("${circleup.auth.rules.cache-ttl:PT15M}") Duration cacheTtl
    ) {
        return new RedisRulesCache(redisTemplate, JsonMapper.builder().build(), cacheTtl, RULES_KEY_PREFIX);
    }

    @Bean
    public RuleResolver authRuleResolver(
            AuthRuleSource ruleSource,
            RedisRulesCache authRedisRulesCache
    ) {
        RuleSet authFallbackDefaults = RuleSet.builder()
                .minAge(13)
                .maxAge(100)
                .build();
        return new RuleResolver(ruleSource, authRedisRulesCache, authFallbackDefaults);
    }
}

