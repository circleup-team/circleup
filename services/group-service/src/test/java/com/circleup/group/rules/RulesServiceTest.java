package com.circleup.group.rules;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.common.rules.RedisRulesCache;
import com.circleup.common.rules.RuleResolver;
import com.circleup.common.rules.RuleScope;
import com.circleup.common.rules.RuleSet;
import com.circleup.common.rules.RuleSource;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;

class RulesServiceTest {

    private static final Instant FIXED_INSTANT = Instant.parse("2026-12-21T08:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_INSTANT, ZoneOffset.UTC);

    private RuleRepository ruleRepository;
    private AuditLogRepository auditLogRepository;
    private RedisRulesCache redisRulesCache;
    private RulesCacheInvalidator cacheInvalidator;
    private RulesService rulesService;

    @BeforeEach
    void setUp() {
        ruleRepository = mock(RuleRepository.class);
        auditLogRepository = mock(AuditLogRepository.class);
        cacheInvalidator = mock(RulesCacheInvalidator.class);
        redisRulesCache = createInMemoryRedisCache(Duration.ofMinutes(15));

        RuleSource dbRuleSource = (scope, scopeId) -> ruleRepository.findRule(scope, scopeId).map(RuleEntity::getRules);
        RuleResolver ruleResolver = new RuleResolver(dbRuleSource, redisRulesCache);

        rulesService = new RulesService(
                ruleRepository,
                auditLogRepository,
                ruleResolver,
                cacheInvalidator,
                FIXED_CLOCK
        );

        when(ruleRepository.findRule(any(), any())).thenCallRealMethod();
    }

    @Test
    void getEffectiveRulesResolvesPrecedenceAndCachesMissThenServesCacheHit() {
        RuleSet globalRules = new RuleSet(2, 50, 13, 120, 10, 8);
        RuleSet regionRules = RuleSet.builder().minAge(16).maxImageMb(5).build();
        RuleSet orgRules = RuleSet.builder().maxGroupSize(25).minAge(18).build();

        when(ruleRepository.findByScopeAndScopeIdIsNull(RuleScope.GLOBAL))
                .thenReturn(Optional.of(new RuleEntity(RuleScope.GLOBAL, null, globalRules, 1, null)));
        when(ruleRepository.findByScopeAndScopeId(RuleScope.REGION, "EU"))
                .thenReturn(Optional.of(new RuleEntity(RuleScope.REGION, "EU", regionRules, 1, null)));
        when(ruleRepository.findByScopeAndScopeId(RuleScope.ORG, "org-acme"))
                .thenReturn(Optional.of(new RuleEntity(RuleScope.ORG, "org-acme", orgRules, 1, null)));

        // First call: cache miss -> queries DB and caches merged result
        RuleSet first = rulesService.getEffectiveRules("org-acme", "EU");
        assertThat(first).isEqualTo(new RuleSet(2, 25, 18, 120, 5, 8));

        // Second call: cache hit -> zero additional DB lookups
        RuleSet second = rulesService.getEffectiveRules("org-acme", "EU");
        assertThat(second).isEqualTo(first);

        verify(ruleRepository, times(1)).findByScopeAndScopeIdIsNull(RuleScope.GLOBAL);
        verify(ruleRepository, times(1)).findByScopeAndScopeId(RuleScope.REGION, "EU");
        verify(ruleRepository, times(1)).findByScopeAndScopeId(RuleScope.ORG, "org-acme");
    }

    @Test
    void getRulesReturnsEntityOrThrowsNotFound() {
        UUID ruleId = UUID.randomUUID();
        RuleEntity global = new RuleEntity(RuleScope.GLOBAL, null, RuleSet.DEFAULT, 1, null);
        global.setId(ruleId);
        global.setCreatedAt(FIXED_INSTANT);
        global.setUpdatedAt(FIXED_INSTANT);

        when(ruleRepository.findByScopeAndScopeIdIsNull(RuleScope.GLOBAL)).thenReturn(Optional.of(global));
        when(ruleRepository.findByScopeAndScopeId(RuleScope.REGION, "APAC")).thenReturn(Optional.empty());

        RuleResponse response = rulesService.getRules(RuleScope.GLOBAL, null);
        assertThat(response.id()).isEqualTo(ruleId);
        assertThat(response.scope()).isEqualTo(RuleScope.GLOBAL);
        assertThat(response.rules()).isEqualTo(RuleSet.DEFAULT);

        assertThatThrownBy(() -> rulesService.getRules(RuleScope.REGION, "APAC"))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.NOT_FOUND);
    }

    @Test
    void updateRulesCreatesNewScopeRowInvalidatesCacheAndWritesAuditLog() {
        UUID actorId = UUID.randomUUID();
        UUID generatedId = UUID.randomUUID();
        RuleSet orgOverride = RuleSet.builder().maxGroupSize(30).maxCallUsers(12).build();

        when(ruleRepository.findByScopeAndScopeId(RuleScope.ORG, "org-1")).thenReturn(Optional.empty());
        when(ruleRepository.save(any(RuleEntity.class))).thenAnswer(inv -> {
            RuleEntity entity = inv.getArgument(0, RuleEntity.class);
            entity.setId(generatedId);
            return entity;
        });

        RuleResponse response = rulesService.updateRules(RuleScope.ORG, "org-1", orgOverride, actorId);

        assertThat(response.id()).isEqualTo(generatedId);
        assertThat(response.scope()).isEqualTo(RuleScope.ORG);
        assertThat(response.scopeId()).isEqualTo("org-1");
        assertThat(response.version()).isEqualTo(1);
        assertThat(response.updatedBy()).isEqualTo(actorId);
        assertThat(response.rules()).isEqualTo(orgOverride);

        verify(cacheInvalidator).invalidateScope(RuleScope.ORG, "org-1");

        ArgumentCaptor<AuditLogEntity> auditCaptor = ArgumentCaptor.forClass(AuditLogEntity.class);
        verify(auditLogRepository).save(auditCaptor.capture());
        AuditLogEntity audit = auditCaptor.getValue();
        assertThat(audit.getActorId()).isEqualTo(actorId);
        assertThat(audit.getAction()).isEqualTo(RulesService.ACTION_RULE_CREATED);
        assertThat(audit.getEntityType()).isEqualTo(RulesService.ENTITY_TYPE_RULES);
        assertThat(audit.getEntityId()).isEqualTo(generatedId);
        assertThat(audit.getBeforeState()).isNull();
        assertThat(audit.getAfterState()).containsEntry("version", 1);
        assertThat(audit.getAfterState()).containsEntry("scope", "ORG");
    }

    @Test
    void updateRulesUpdatesExistingRowIncrementsVersionInvalidatesCacheAndLogsBeforeAndAfter() {
        UUID actorId = UUID.randomUUID();
        UUID existingId = UUID.randomUUID();
        RuleSet initialGlobal = new RuleSet(2, 50, 13, 120, 10, 8);
        RuleSet updatedGlobal = new RuleSet(3, 60, 14, 120, 15, 10);

        RuleEntity existing = new RuleEntity(RuleScope.GLOBAL, null, initialGlobal, 1, null);
        existing.setId(existingId);
        existing.setCreatedAt(FIXED_INSTANT.minusSeconds(3600));
        existing.setUpdatedAt(FIXED_INSTANT.minusSeconds(3600));

        when(ruleRepository.findByScopeAndScopeIdIsNull(RuleScope.GLOBAL)).thenReturn(Optional.of(existing));
        when(ruleRepository.save(any(RuleEntity.class))).thenAnswer(inv -> inv.getArgument(0, RuleEntity.class));

        RuleResponse response = rulesService.updateRules(RuleScope.GLOBAL, null, updatedGlobal, actorId);

        assertThat(response.version()).isEqualTo(2);
        assertThat(response.rules()).isEqualTo(updatedGlobal);
        assertThat(response.updatedBy()).isEqualTo(actorId);

        verify(cacheInvalidator).invalidateScope(RuleScope.GLOBAL, null);

        ArgumentCaptor<AuditLogEntity> auditCaptor = ArgumentCaptor.forClass(AuditLogEntity.class);
        verify(auditLogRepository).save(auditCaptor.capture());
        AuditLogEntity audit = auditCaptor.getValue();
        assertThat(audit.getAction()).isEqualTo(RulesService.ACTION_RULE_UPDATED);
        assertThat(audit.getEntityId()).isEqualTo(existingId);
        assertThat(audit.getBeforeState()).containsEntry("version", 1);
        assertThat(audit.getAfterState()).containsEntry("version", 2);
    }

    @Test
    void updateRulesRejectsInvalidScopeArgumentsWithoutPersisting() {
        UUID actorId = UUID.randomUUID();

        assertThatThrownBy(() -> rulesService.updateRules(RuleScope.GLOBAL, "unexpected", RuleSet.DEFAULT, actorId))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> rulesService.updateRules(RuleScope.REGION, "  ", RuleSet.DEFAULT, actorId))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> rulesService.updateRules(RuleScope.GLOBAL, null, RuleSet.builder().minAge(16).build(), actorId))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> rulesService.updateRules(RuleScope.ORG, "org-1", RuleSet.empty(), actorId))
                .isInstanceOf(IllegalArgumentException.class);

        verify(ruleRepository, never()).save(any());
        verify(auditLogRepository, never()).save(any());
        verify(cacheInvalidator, never()).invalidateScope(any(), any());
    }

    @Test
    void updateRulesRejectsOrgOverrideWhenMaxGroupSizeFallsBelowInheritedGlobalMin() {
        UUID actorId = UUID.randomUUID();
        when(ruleRepository.findByScopeAndScopeIdIsNull(RuleScope.GLOBAL))
                .thenReturn(Optional.of(new RuleEntity(RuleScope.GLOBAL, null, RuleSet.DEFAULT, 1, null)));

        assertThatThrownBy(() -> rulesService.updateRules(
                RuleScope.ORG, "org-1", RuleSet.builder().maxGroupSize(1).build(), actorId))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("minGroupSize (2) must be <= maxGroupSize (1)");

        verify(ruleRepository, never()).save(any());
        verify(auditLogRepository, never()).save(any());
        verify(cacheInvalidator, never()).invalidateScope(any(), any());
    }

    @Test
    void updateRulesRejectsRegionOverrideWhenMaxGroupSizeFallsBelowInheritedGlobalMin() {
        UUID actorId = UUID.randomUUID();
        when(ruleRepository.findByScopeAndScopeIdIsNull(RuleScope.GLOBAL))
                .thenReturn(Optional.of(new RuleEntity(RuleScope.GLOBAL, null, RuleSet.DEFAULT, 1, null)));

        assertThatThrownBy(() -> rulesService.updateRules(
                RuleScope.REGION, "EU", RuleSet.builder().maxGroupSize(1).build(), actorId))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("minGroupSize (2) must be <= maxGroupSize (1)");

        verify(ruleRepository, never()).save(any());
        verify(auditLogRepository, never()).save(any());
        verify(cacheInvalidator, never()).invalidateScope(any(), any());
    }

    @Test
    void updateRulesRejectsMinMaxAgeConflictsAcrossInheritedScopes() {
        UUID actorId = UUID.randomUUID();
        RuleSet globalWithMin18Max60 = new RuleSet(2, 50, 18, 60, 10, 8);
        when(ruleRepository.findByScopeAndScopeIdIsNull(RuleScope.GLOBAL))
                .thenReturn(Optional.of(new RuleEntity(RuleScope.GLOBAL, null, globalWithMin18Max60, 1, null)));

        assertThatThrownBy(() -> rulesService.updateRules(
                RuleScope.ORG, "org-youth", RuleSet.builder().maxAge(16).build(), actorId))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("minAge (18) must be <= maxAge (16)");

        assertThatThrownBy(() -> rulesService.updateRules(
                RuleScope.REGION, "IN", RuleSet.builder().minAge(65).build(), actorId))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("minAge (65) must be <= maxAge (60)");

        verify(ruleRepository, never()).save(any());
        verify(auditLogRepository, never()).save(any());
        verify(cacheInvalidator, never()).invalidateScope(any(), any());
    }

    @Test
    void updateRulesRejectsGlobalChangeConflictingWithExistingOrgRow() {
        UUID actorId = UUID.randomUUID();
        RuleEntity existingOrg = new RuleEntity(
                RuleScope.ORG, "org-small", RuleSet.builder().maxGroupSize(10).build(), 1, actorId);
        when(ruleRepository.findAllByScope(RuleScope.ORG)).thenReturn(List.of(existingOrg));
        when(ruleRepository.findAllByScope(RuleScope.REGION)).thenReturn(List.of());

        RuleSet stricterGlobal = new RuleSet(12, 50, 13, 120, 10, 8);
        assertThatThrownBy(() -> rulesService.updateRules(RuleScope.GLOBAL, null, stricterGlobal, actorId))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("ORG:org-small")
                .hasMessageContaining("minGroupSize (12) must be <= maxGroupSize (10)");

        verify(ruleRepository, never()).save(any());
        verify(auditLogRepository, never()).save(any());
        verify(cacheInvalidator, never()).invalidateScope(any(), any());
    }

    @Test
    void updateRulesRejectsOrgOrRegionConflictAcrossNarrowerAndSiblingScopes() {
        UUID actorId = UUID.randomUUID();
        RuleEntity regionEu = new RuleEntity(
                RuleScope.REGION, "EU", RuleSet.builder().minGroupSize(10).build(), 1, actorId);
        RuleEntity orgCaps = new RuleEntity(
                RuleScope.ORG, "org-cap", RuleSet.builder().maxGroupSize(8).build(), 1, actorId);

        when(ruleRepository.findByScopeAndScopeIdIsNull(RuleScope.GLOBAL))
                .thenReturn(Optional.of(new RuleEntity(RuleScope.GLOBAL, null, RuleSet.DEFAULT, 1, null)));
        when(ruleRepository.findAllByScope(RuleScope.REGION)).thenReturn(List.of(regionEu));
        when(ruleRepository.findAllByScope(RuleScope.ORG)).thenReturn(List.of(orgCaps));

        assertThatThrownBy(() -> rulesService.updateRules(
                RuleScope.ORG, "org-new", RuleSet.builder().maxGroupSize(5).build(), actorId))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("REGION:EU")
                .hasMessageContaining("minGroupSize (10) must be <= maxGroupSize (5)");

        assertThatThrownBy(() -> rulesService.updateRules(
                RuleScope.REGION, "APAC", RuleSet.builder().minGroupSize(12).build(), actorId))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("ORG:org-cap")
                .hasMessageContaining("minGroupSize (12) must be <= maxGroupSize (8)");

        verify(ruleRepository, never()).save(any());
        verify(auditLogRepository, never()).save(any());
        verify(cacheInvalidator, never()).invalidateScope(any(), any());
    }

    @Test
    void updateRulesAllowsValidPartialOverrideThatRespectsInheritedBounds() {
        UUID actorId = UUID.randomUUID();
        UUID savedId = UUID.randomUUID();
        RuleEntity regionEu = new RuleEntity(
                RuleScope.REGION, "EU", RuleSet.builder().minAge(16).build(), 1, actorId);
        when(ruleRepository.findByScopeAndScopeIdIsNull(RuleScope.GLOBAL))
                .thenReturn(Optional.of(new RuleEntity(RuleScope.GLOBAL, null, RuleSet.DEFAULT, 1, null)));
        when(ruleRepository.findAllByScope(RuleScope.REGION)).thenReturn(List.of(regionEu));
        when(ruleRepository.findByScopeAndScopeId(RuleScope.ORG, "org-valid")).thenReturn(Optional.empty());
        when(ruleRepository.save(any(RuleEntity.class))).thenAnswer(inv -> {
            RuleEntity entity = inv.getArgument(0, RuleEntity.class);
            entity.setId(savedId);
            return entity;
        });

        RuleSet partialOrg = RuleSet.builder().maxGroupSize(10).maxAge(90).build();
        RuleResponse saved = rulesService.updateRules(RuleScope.ORG, "org-valid", partialOrg, actorId);

        assertThat(saved.id()).isEqualTo(savedId);
        assertThat(saved.rules()).isEqualTo(partialOrg);
        verify(ruleRepository).save(any(RuleEntity.class));
        verify(auditLogRepository).save(any(AuditLogEntity.class));
        verify(cacheInvalidator).invalidateScope(RuleScope.ORG, "org-valid");
    }

    @Test
    void getEffectiveJoinRulesCombinesResolvedMaxGroupSizeWithJoinLimits() {
        when(ruleRepository.findByScopeAndScopeIdIsNull(RuleScope.GLOBAL))
                .thenReturn(Optional.of(new RuleEntity(RuleScope.GLOBAL, null, RuleSet.DEFAULT, 1, null)));
        when(ruleRepository.findByScopeAndScopeId(RuleScope.ORG, "org-1"))
                .thenReturn(Optional.of(new RuleEntity(RuleScope.ORG, "org-1", RuleSet.builder().maxGroupSize(15).build(), 1, null)));

        RulesService customService = new RulesService(
                ruleRepository,
                auditLogRepository,
                new RuleResolver((scope, scopeId) -> ruleRepository.findRule(scope, scopeId).map(RuleEntity::getRules)),
                cacheInvalidator,
                FIXED_CLOCK,
                Duration.ofHours(48),
                12
        );

        RulesService.GroupJoinRules joinRules = customService.getEffectiveJoinRules("org-1", null);
        assertThat(joinRules.maxGroupSize()).isEqualTo(15);
        assertThat(joinRules.minAccountAge()).isEqualTo(Duration.ofHours(48));
        assertThat(joinRules.maxGroupsPerUser()).isEqualTo(12);
    }

    @SuppressWarnings("unchecked")
    private static RedisRulesCache createInMemoryRedisCache(Duration ttl) {
        Map<String, String> store = new HashMap<>();
        StringRedisTemplate template = mock(StringRedisTemplate.class);
        ValueOperations<String, String> valueOps = mock(ValueOperations.class);

        when(template.opsForValue()).thenReturn(valueOps);
        when(valueOps.get(anyString())).thenAnswer(inv -> store.get(inv.getArgument(0, String.class)));
        doAnswer(inv -> {
            store.put(inv.getArgument(0, String.class), inv.getArgument(1, String.class));
            return null;
        }).when(valueOps).set(anyString(), anyString(), any(Duration.class));
        when(template.delete(anyString())).thenAnswer(inv -> store.remove(inv.getArgument(0, String.class)) != null);

        return new RedisRulesCache(template, ttl);
    }
}
