package com.circleup.auth.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.auth.entity.AuthAuditLogEntity;
import com.circleup.auth.repository.AuthAuditLogRepository;
import com.circleup.auth.rules.AuthRuleCache;
import com.circleup.auth.rules.AuthRuleEntity;
import com.circleup.auth.rules.AuthRuleRepository;
import com.circleup.auth.rules.AuthRuleService;
import com.circleup.auth.rules.AuthRuleSource;
import com.circleup.auth.rules.EffectiveAuthRulesResponse;
import com.circleup.auth.rules.UpdateAuthRulesRequest;
import com.circleup.common.rules.RedisRulesCache;
import com.circleup.common.rules.RuleResolver;
import com.circleup.common.rules.RuleScope;
import com.circleup.common.rules.RuleSet;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.data.redis.core.Cursor;
import org.springframework.data.redis.core.ScanOptions;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import tools.jackson.databind.json.JsonMapper;

class AuthRuleCacheTest {

    private Map<String, String> redisStore;
    private Map<RuleScope, Map<String, AuthRuleEntity>> ruleTable;
    private AuthRuleRepository authRuleRepository;
    private AuthAuditLogRepository auditRepo;
    private AuthRuleCache authRuleCache;
    private AuthRuleService authRuleService;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        redisStore = new ConcurrentHashMap<>();
        ruleTable = new ConcurrentHashMap<>();
        ruleTable.put(RuleScope.GLOBAL, new ConcurrentHashMap<>());
        ruleTable.put(RuleScope.REGION, new ConcurrentHashMap<>());
        ruleTable.put(RuleScope.ORG, new ConcurrentHashMap<>());

        StringRedisTemplate redisTemplate = mock(StringRedisTemplate.class);
        ValueOperations<String, String> valueOps = mock(ValueOperations.class);
        when(redisTemplate.opsForValue()).thenReturn(valueOps);

        when(valueOps.get(anyString())).thenAnswer(inv -> redisStore.get(inv.getArgument(0)));
        doAnswer(inv -> {
            redisStore.put(inv.getArgument(0), inv.getArgument(1));
            return null;
        }).when(valueOps).set(anyString(), anyString(), any(Duration.class));
        when(valueOps.increment(anyString())).thenAnswer(inv -> {
            String key = inv.getArgument(0);
            String updated = redisStore.compute(key, (k, existing) -> {
                long cur = existing == null ? 0L : Long.parseLong(existing);
                return Long.toString(cur + 1L);
            });
            return Long.parseLong(updated);
        });
        when(redisTemplate.delete(anyString())).thenAnswer(inv -> redisStore.remove(inv.getArgument(0)) != null);
        when(redisTemplate.delete(anyCollection())).thenAnswer(inv -> {
            Collection<String> keys = inv.getArgument(0);
            long count = 0;
            for (String k : keys) {
                if (redisStore.remove(k) != null) {
                    count++;
                }
            }
            return count;
        });
        when(redisTemplate.scan(any(ScanOptions.class))).thenAnswer(inv -> {
            ScanOptions opts = inv.getArgument(0);
            String pattern = opts.getPattern();
            String regex = pattern == null ? ".*" : pattern.replace(".", "\\.").replace("*", ".*");
            Iterator<String> matching = redisStore.keySet().stream()
                    .filter(k -> k.matches(regex))
                    .toList()
                    .iterator();
            Cursor<String> cursor = mock(Cursor.class);
            when(cursor.hasNext()).thenAnswer(i -> matching.hasNext());
            when(cursor.next()).thenAnswer(i -> matching.next());
            return cursor;
        });

        putRule(RuleScope.GLOBAL, "GLOBAL", 13, 100, true);

        authRuleRepository = mock(AuthRuleRepository.class);
        when(authRuleRepository.findByScopeAndScopeId(any(RuleScope.class), anyString())).thenAnswer(inv -> {
            RuleScope s = inv.getArgument(0);
            String id = inv.getArgument(1);
            return Optional.ofNullable(ruleTable.get(s).get(id));
        });
        when(authRuleRepository.saveAndFlush(any(AuthRuleEntity.class))).thenAnswer(inv -> {
            AuthRuleEntity entity = inv.getArgument(0);
            if (entity.getId() == null) {
                entity.setId(UUID.randomUUID());
            }
            ruleTable.get(entity.getScope()).put(entity.getScopeId(), entity);
            return entity;
        });

        auditRepo = mock(AuthAuditLogRepository.class);
        when(auditRepo.saveAndFlush(any(AuthAuditLogEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        RedisRulesCache redisRulesCache = new RedisRulesCache(
                redisTemplate,
                JsonMapper.builder().build(),
                Duration.ofMinutes(15),
                "auth:rules"
        );
        RuleResolver ruleResolver = new RuleResolver(
                new AuthRuleSource(authRuleRepository),
                redisRulesCache,
                RuleSet.builder().minAge(13).maxAge(100).build()
        );
        authRuleCache = new AuthRuleCache(redisTemplate, ruleResolver, Duration.ofMinutes(15));
        authRuleService = new AuthRuleService(
                authRuleRepository,
                auditRepo,
                ruleResolver,
                authRuleCache,
                Clock.fixed(Instant.parse("2026-12-20T12:00:00Z"), ZoneOffset.UTC)
        );
    }

    @Test
    void isolatesSameOrganizationAcrossDifferentRegionsWhenNoOrgRuleExists() {
        putRule(RuleScope.REGION, "in-south", 16, 100, true);
        putRule(RuleScope.REGION, "us-east", 18, 90, false);

        EffectiveAuthRulesResponse south = authRuleService.getEffectiveRules("org-shared", "in-south");
        EffectiveAuthRulesResponse east = authRuleService.getEffectiveRules("org-shared", "us-east");

        assertThat(south.minAge()).isEqualTo(16);
        assertThat(south.maxAge()).isEqualTo(100);
        assertThat(south.registrationEnabled()).isTrue();

        assertThat(east.minAge()).isEqualTo(18);
        assertThat(east.maxAge()).isEqualTo(90);
        assertThat(east.registrationEnabled()).isFalse();

        assertThat(redisStore)
                .containsKey("auth:rules:ORG:org-shared:REGION:in-south")
                .containsKey("auth:rules:ORG:org-shared:REGION:us-east");

        // Both regions stay cached simultaneously without overwriting each other.
        clearInvocations(authRuleRepository);
        assertThat(authRuleService.getEffectiveRules("org-shared", "in-south")).isEqualTo(south);
        assertThat(authRuleService.getEffectiveRules("org-shared", "us-east")).isEqualTo(east);
        verifyNoInteractions(authRuleRepository);

        // Updating in-south evicts only in-south cache; us-east remains cached.
        authRuleService.updateRule(
                UUID.randomUUID(),
                "REGION",
                "in-south",
                new UpdateAuthRulesRequest(20, 99, true)
        );
        assertThat(redisStore).doesNotContainKey("auth:rules:ORG:org-shared:REGION:in-south");
        assertThat(redisStore).containsKey("auth:rules:ORG:org-shared:REGION:us-east");

        EffectiveAuthRulesResponse updatedSouth = authRuleService.getEffectiveRules("org-shared", "in-south");
        assertThat(updatedSouth.minAge()).isEqualTo(20);
        assertThat(updatedSouth.maxAge()).isEqualTo(99);
        assertThat(authRuleService.getEffectiveRules("org-shared", "us-east")).isEqualTo(east);
    }

    @Test
    void cachesUnderScopeKeyAndInvalidatesInheritedEntriesImmediatelyOnUpdate() {
        putRule(RuleScope.REGION, "in-south", 16, null, null);
        putRule(RuleScope.ORG, "org-alpha", null, 65, null);

        EffectiveAuthRulesResponse first = authRuleService.getEffectiveRules("org-alpha", "in-south");
        assertThat(first.minAge()).isEqualTo(16);
        assertThat(first.maxAge()).isEqualTo(65);
        assertThat(first.registrationEnabled()).isTrue();
        assertThat(redisStore).containsKey("auth:rules:ORG:org-alpha:REGION:in-south");

        clearInvocations(authRuleRepository);
        EffectiveAuthRulesResponse second = authRuleService.getEffectiveRules("org-alpha", "in-south");
        assertThat(second).isEqualTo(first);
        verifyNoInteractions(authRuleRepository);

        // Admin updates REGION minAge to 18 and disables registration; ORG inherits both!
        authRuleService.updateRule(
                UUID.randomUUID(),
                "REGION",
                "in-south",
                new UpdateAuthRulesRequest(18, null, false)
        );
        assertThat(redisStore).doesNotContainKey("auth:rules:ORG:org-alpha:REGION:in-south");

        EffectiveAuthRulesResponse afterRegionUpdate = authRuleService.getEffectiveRules("org-alpha", "in-south");
        assertThat(afterRegionUpdate.minAge()).isEqualTo(18);
        assertThat(afterRegionUpdate.maxAge()).isEqualTo(65);
        assertThat(afterRegionUpdate.registrationEnabled()).isFalse();

        // Admin updates GLOBAL maxAge -> evicts GLOBAL, REGION, and ORG keys alike, preserving version key.
        authRuleService.updateRule(
                UUID.randomUUID(),
                "GLOBAL",
                "GLOBAL",
                new UpdateAuthRulesRequest(14, 90, true)
        );
        assertThat(redisStore.keySet().stream().filter(k -> k.startsWith("auth:rules:")).toList()).isEmpty();
        assertThat(redisStore).containsKey("auth:rules-version");

        EffectiveAuthRulesResponse globalRead = authRuleService.getEffectiveRules(null, null);
        assertThat(globalRead.minAge()).isEqualTo(14);
        assertThat(globalRead.maxAge()).isEqualTo(90);
        assertThat(redisStore).containsKey("auth:rules:GLOBAL:GLOBAL");
    }

    @Test
    void doesNotInvalidateCacheWhenDatabaseWriteFailsOrTransactionRollsBack() {
        putRule(RuleScope.REGION, "in-south", 15, 95, true);
        EffectiveAuthRulesResponse cachedBefore = authRuleService.getEffectiveRules(null, "in-south");
        assertThat(cachedBefore.minAge()).isEqualTo(15);
        assertThat(redisStore).containsKey("auth:rules:REGION:in-south");

        // Case A: exception thrown by audit_log write before commit.
        when(auditRepo.saveAndFlush(any(AuthAuditLogEntity.class)))
                .thenThrow(new DataAccessResourceFailureException("Simulated DB failure"));

        assertThatThrownBy(() -> authRuleService.updateRule(
                UUID.randomUUID(),
                "REGION",
                "in-south",
                new UpdateAuthRulesRequest(21, 90, false)
        )).isInstanceOf(DataAccessResourceFailureException.class);
        assertThat(redisStore).containsKey("auth:rules:REGION:in-south");

        // Case B: Spring transaction synchronization active, then rolled back instead of committed.
        when(auditRepo.saveAndFlush(any(AuthAuditLogEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        TransactionSynchronizationManager.initSynchronization();
        try {
            authRuleService.updateRule(
                    UUID.randomUUID(),
                    "REGION",
                    "in-south",
                    new UpdateAuthRulesRequest(21, 90, false)
            );
            // Before commit/rollback, cache has NOT been invalidated prematurely.
            assertThat(redisStore).containsKey("auth:rules:REGION:in-south");

            List<TransactionSynchronization> syncs = TransactionSynchronizationManager.getSynchronizations();
            syncs.forEach(s -> s.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK));
            assertThat(redisStore).containsKey("auth:rules:REGION:in-south");
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void preventsStaleCachePopulationWhenReadAndUpdateExecuteConcurrently() throws Exception {
        CountDownLatch readerInsideDbLookup = new CountDownLatch(1);
        CountDownLatch writerCommitted = new CountDownLatch(1);
        AtomicInteger readInvocation = new AtomicInteger(0);

        when(authRuleRepository.findByScopeAndScopeId(RuleScope.REGION, "in-south")).thenAnswer(inv -> {
            int call = readInvocation.incrementAndGet();
            if (call == 1) {
                readerInsideDbLookup.countDown();
                assertThat(writerCommitted.await(5, TimeUnit.SECONDS)).isTrue();
            }
            return Optional.ofNullable(ruleTable.get(RuleScope.REGION).get("in-south"));
        });

        putRule(RuleScope.REGION, "in-south", 13, 100, true);

        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<EffectiveAuthRulesResponse> readerFuture =
                    pool.submit(() -> authRuleService.getEffectiveRules(null, "in-south"));

            assertThat(readerInsideDbLookup.await(5, TimeUnit.SECONDS)).isTrue();

            authRuleService.updateRule(
                    UUID.randomUUID(),
                    "REGION",
                    "in-south",
                    new UpdateAuthRulesRequest(19, 95, false)
            );
            writerCommitted.countDown();

            EffectiveAuthRulesResponse readerResult = readerFuture.get(5, TimeUnit.SECONDS);
            assertThat(readerResult.minAge()).isEqualTo(19);
            assertThat(readerResult.maxAge()).isEqualTo(95);
            assertThat(readerResult.registrationEnabled()).isFalse();

            // Subsequent cached read must reflect the new 19..95 values, never stale 13..100.
            clearInvocations(authRuleRepository);
            EffectiveAuthRulesResponse afterConcurrent = authRuleService.getEffectiveRules(null, "in-south");
            assertThat(afterConcurrent.minAge()).isEqualTo(19);
            assertThat(afterConcurrent.maxAge()).isEqualTo(95);
            assertThat(afterConcurrent.registrationEnabled()).isFalse();
            verifyNoInteractions(authRuleRepository);
        } finally {
            pool.shutdownNow();
        }
    }

    private void putRule(
            RuleScope scope,
            String scopeId,
            Integer minAge,
            Integer maxAge,
            Boolean registrationEnabled
    ) {
        AuthRuleEntity entity = new AuthRuleEntity();
        entity.setId(UUID.randomUUID());
        entity.setScope(scope);
        entity.setScopeId(scopeId);
        entity.setMinAge(minAge);
        entity.setMaxAge(maxAge);
        entity.setRegistrationEnabled(registrationEnabled);
        entity.setUpdatedAt(Instant.now());
        ruleTable.get(scope).put(scopeId, entity);
    }
}
