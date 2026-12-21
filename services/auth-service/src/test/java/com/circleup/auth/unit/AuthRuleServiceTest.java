package com.circleup.auth.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.auth.entity.AuthAuditLogEntity;
import com.circleup.auth.exception.AuthRuleViolationException;
import com.circleup.auth.repository.AuthAuditLogRepository;
import com.circleup.auth.rules.AuthRuleCache;
import com.circleup.auth.rules.AuthRuleDto;
import com.circleup.auth.rules.AuthRuleEntity;
import com.circleup.auth.rules.AuthRuleRepository;
import com.circleup.auth.rules.AuthRuleService;
import com.circleup.auth.rules.AuthRuleSource;
import com.circleup.auth.rules.EffectiveAuthRulesResponse;
import com.circleup.auth.rules.UpdateAuthRulesRequest;
import com.circleup.common.rules.RuleResolver;
import com.circleup.common.rules.RuleScope;
import com.circleup.common.rules.RuleSet;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

class AuthRuleServiceTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-20T10:15:30Z");
    private static final LocalDate FIXED_TODAY = LocalDate.of(2026, 12, 20);

    private AuthRuleRepository authRuleRepository;
    private AuthAuditLogRepository auditLogRepository;
    private AuthRuleCache authRuleCache;
    private AuthRuleService authRuleService;

    @BeforeEach
    void setUp() {
        authRuleRepository = mock(AuthRuleRepository.class);
        auditLogRepository = mock(AuthAuditLogRepository.class);
        authRuleCache = mock(AuthRuleCache.class);
        when(authRuleCache.getEffective(any(), any())).thenReturn(Optional.empty());
        when(authRuleCache.currentEpochToken()).thenReturn("0:0");
        when(authRuleCache.putEffectiveIfUnchanged(any(), any())).thenReturn(true);

        AuthRuleSource ruleSource = new AuthRuleSource(authRuleRepository);
        RuleResolver ruleResolver = new RuleResolver(
                ruleSource,
                null,
                RuleSet.builder().minAge(13).maxAge(100).build()
        );
        Clock fixedClock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

        authRuleService = new AuthRuleService(
                authRuleRepository,
                auditLogRepository,
                ruleResolver,
                authRuleCache,
                fixedClock
        );
    }

    @Test
    void enforcesInclusiveAgeBoundaries12_13_100_101UsingGlobalDefaults() {
        AuthRuleEntity global = ruleEntity(RuleScope.GLOBAL, "GLOBAL", 13, 100, true);
        when(authRuleRepository.findByScopeAndScopeId(RuleScope.GLOBAL, "GLOBAL"))
                .thenReturn(Optional.of(global));

        assertThatThrownBy(() -> authRuleService.validateRegistrationAge(12, null, "in-south"))
                .isInstanceOf(AuthRuleViolationException.class)
                .satisfies(ex -> {
                    AuthRuleViolationException violation = (AuthRuleViolationException) ex;
                    assertThat(violation.getStatus().value()).isEqualTo(422);
                    assertThat(violation.getCode()).isEqualTo(AuthRuleService.CODE_AGE_NOT_ALLOWED);
                });

        EffectiveAuthRulesResponse minPass = authRuleService.validateRegistrationAge(13, null, "in-south");
        EffectiveAuthRulesResponse maxPass = authRuleService.validateRegistrationAge(100, null, "in-south");
        assertThat(minPass.minAge()).isEqualTo(13);
        assertThat(maxPass.maxAge()).isEqualTo(100);

        assertThatThrownBy(() -> authRuleService.validateRegistrationAge(101, null, "in-south"))
                .isInstanceOf(AuthRuleViolationException.class)
                .satisfies(ex -> {
                    AuthRuleViolationException violation = (AuthRuleViolationException) ex;
                    assertThat(violation.getStatus().value()).isEqualTo(422);
                    assertThat(violation.getCode()).isEqualTo(AuthRuleService.CODE_AGE_NOT_ALLOWED);
                });
    }

    @Test
    void enforcesDateOfBirthBoundariesOnFixedClock() {
        AuthRuleEntity global = ruleEntity(RuleScope.GLOBAL, "GLOBAL", 13, 100, true);
        when(authRuleRepository.findByScopeAndScopeId(RuleScope.GLOBAL, "GLOBAL"))
                .thenReturn(Optional.of(global));

        // 13th birthday today -> allowed
        authRuleService.validateRegistrationEligibility(FIXED_TODAY.minusYears(13), FIXED_TODAY, null, "in-south");
        // Turns 13 tomorrow -> 12 years old -> rejected
        assertThatThrownBy(() -> authRuleService.validateRegistrationEligibility(
                FIXED_TODAY.minusYears(13).plusDays(1), FIXED_TODAY, null, "in-south"))
                .isInstanceOf(AuthRuleViolationException.class)
                .extracting("code")
                .isEqualTo(AuthRuleService.CODE_AGE_NOT_ALLOWED);

        // Exactly 100 years old -> allowed
        authRuleService.validateRegistrationEligibility(FIXED_TODAY.minusYears(100), FIXED_TODAY, null, "in-south");
        // 101 years old -> rejected
        assertThatThrownBy(() -> authRuleService.validateRegistrationEligibility(
                FIXED_TODAY.minusYears(101), FIXED_TODAY, null, "in-south"))
                .isInstanceOf(AuthRuleViolationException.class)
                .extracting("code")
                .isEqualTo(AuthRuleService.CODE_AGE_NOT_ALLOWED);
    }

    @Test
    void rejectsRegistrationWhenDisabledByApplicableScope() {
        AuthRuleEntity global = ruleEntity(RuleScope.GLOBAL, "GLOBAL", 13, 100, true);
        AuthRuleEntity region = ruleEntity(RuleScope.REGION, "in-south", null, null, false);
        when(authRuleRepository.findByScopeAndScopeId(RuleScope.GLOBAL, "GLOBAL"))
                .thenReturn(Optional.of(global));
        when(authRuleRepository.findByScopeAndScopeId(RuleScope.REGION, "in-south"))
                .thenReturn(Optional.of(region));

        assertThatThrownBy(() -> authRuleService.validateRegistrationAge(25, null, "in-south"))
                .isInstanceOf(AuthRuleViolationException.class)
                .satisfies(ex -> {
                    AuthRuleViolationException violation = (AuthRuleViolationException) ex;
                    assertThat(violation.getStatus().value()).isEqualTo(422);
                    assertThat(violation.getCode()).isEqualTo(AuthRuleService.CODE_FEATURE_DISABLED);
                });
    }

    @Test
    void resolvesOrgOverRegionOverGlobalAndSkipsOrgWhenAbsent() {
        AuthRuleEntity global = ruleEntity(RuleScope.GLOBAL, "GLOBAL", 13, 100, true);
        AuthRuleEntity region = ruleEntity(RuleScope.REGION, "in-south", 16, null, false);
        AuthRuleEntity org = ruleEntity(RuleScope.ORG, "org-campus", null, 30, true);

        when(authRuleRepository.findByScopeAndScopeId(RuleScope.GLOBAL, "GLOBAL")).thenReturn(Optional.of(global));
        when(authRuleRepository.findByScopeAndScopeId(RuleScope.REGION, "in-south")).thenReturn(Optional.of(region));
        when(authRuleRepository.findByScopeAndScopeId(RuleScope.ORG, "org-campus")).thenReturn(Optional.of(org));

        EffectiveAuthRulesResponse withOrg = authRuleService.getEffectiveRules("org-campus", "in-south");
        assertThat(withOrg.minAge()).isEqualTo(16);
        assertThat(withOrg.maxAge()).isEqualTo(30);
        assertThat(withOrg.registrationEnabled()).isTrue();
        assertThat(withOrg.orgId()).isEqualTo("org-campus");

        EffectiveAuthRulesResponse withoutOrg = authRuleService.getEffectiveRules("   ", "in-south");
        assertThat(withoutOrg.minAge()).isEqualTo(16);
        assertThat(withoutOrg.maxAge()).isEqualTo(100);
        assertThat(withoutOrg.registrationEnabled()).isFalse();
        assertThat(withoutOrg.orgId()).isNull();
        verify(authRuleRepository, never()).findByScopeAndScopeId(eq(RuleScope.ORG), eq("   "));

        EffectiveAuthRulesResponse globalOnly = authRuleService.getEffectiveRules(null, "unknown-region");
        assertThat(globalOnly.minAge()).isEqualTo(13);
        assertThat(globalOnly.maxAge()).isEqualTo(100);
        assertThat(globalOnly.registrationEnabled()).isTrue();
    }

    @Test
    void updateRuleSavesEntityWritesAuditLogAndInvalidatesCache() {
        UUID actorId = UUID.randomUUID();
        AuthRuleEntity existing = ruleEntity(RuleScope.REGION, "in-south", 13, 100, true);
        when(authRuleRepository.findByScopeAndScopeId(RuleScope.REGION, "in-south"))
                .thenReturn(Optional.of(existing));
        when(authRuleRepository.saveAndFlush(any(AuthRuleEntity.class)))
                .thenAnswer(inv -> inv.getArgument(0));
        when(auditLogRepository.saveAndFlush(any(AuthAuditLogEntity.class)))
                .thenAnswer(inv -> inv.getArgument(0));

        AuthRuleDto updated = authRuleService.updateRule(
                actorId,
                "region",
                "in-south",
                new UpdateAuthRulesRequest(18, 80, false)
        );

        assertThat(updated.scope()).isEqualTo(RuleScope.REGION);
        assertThat(updated.scopeId()).isEqualTo("in-south");
        assertThat(updated.minAge()).isEqualTo(18);
        assertThat(updated.maxAge()).isEqualTo(80);
        assertThat(updated.registrationEnabled()).isFalse();
        assertThat(updated.updatedBy()).isEqualTo(actorId);
        assertThat(updated.updatedAt()).isEqualTo(FIXED_NOW);

        ArgumentCaptor<AuthAuditLogEntity> auditCaptor = ArgumentCaptor.forClass(AuthAuditLogEntity.class);
        verify(auditLogRepository).saveAndFlush(auditCaptor.capture());
        AuthAuditLogEntity audit = auditCaptor.getValue();
        assertThat(audit.getActorId()).isEqualTo(actorId);
        assertThat(audit.getAction()).isEqualTo(AuthRuleService.ACTION_RULES_UPDATED);
        assertThat(audit.getTargetScope()).isEqualTo("REGION");
        assertThat(audit.getTargetScopeId()).isEqualTo("in-south");
        assertThat(audit.getOldValue()).contains("\"minAge\":13", "\"maxAge\":100", "\"registrationEnabled\":true");
        assertThat(audit.getNewValue()).contains("\"minAge\":18", "\"maxAge\":80", "\"registrationEnabled\":false");
        assertThat(audit.getCreatedAt()).isEqualTo(FIXED_NOW);

        verify(authRuleCache).invalidateForScope(RuleScope.REGION, "in-south");
    }

    @Test
    void rejectsInvalidScopesAndRuleBounds() {
        UUID actorId = UUID.randomUUID();
        assertThatThrownBy(() -> authRuleService.updateRule(
                actorId, "TENANT", "t1", new UpdateAuthRulesRequest(18, 90, true)))
                .isInstanceOf(IllegalArgumentException.class);

        assertThatThrownBy(() -> authRuleService.updateRule(
                actorId, "GLOBAL", "in-south", new UpdateAuthRulesRequest(18, 90, true)))
                .isInstanceOf(IllegalArgumentException.class);

        assertThatThrownBy(() -> authRuleService.updateRule(
                actorId, "GLOBAL", "GLOBAL", new UpdateAuthRulesRequest(18, null, true)))
                .isInstanceOf(IllegalArgumentException.class);

        assertThatThrownBy(() -> authRuleService.updateRule(
                actorId, "REGION", "in-south", new UpdateAuthRulesRequest(50, 20, true)))
                .isInstanceOf(IllegalArgumentException.class);

        assertThatThrownBy(() -> authRuleService.updateRule(
                actorId, "ORG", "org-1", new UpdateAuthRulesRequest(null, null, null)))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void listsOrderedRulesAsDtos() {
        AuthRuleEntity global = ruleEntity(RuleScope.GLOBAL, "GLOBAL", 13, 100, true);
        AuthRuleEntity region = ruleEntity(RuleScope.REGION, "in-south", 16, null, null);
        when(authRuleRepository.findAllByOrderByScopeAscScopeIdAsc()).thenReturn(List.of(global, region));

        var response = authRuleService.listAllRules();
        assertThat(response.total()).isEqualTo(2);
        assertThat(response.items()).hasSize(2);
        assertThat(response.items().get(0).scopeId()).isEqualTo("GLOBAL");
        assertThat(response.items().get(1).minAge()).isEqualTo(16);
    }

    private static AuthRuleEntity ruleEntity(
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
        entity.setUpdatedAt(FIXED_NOW);
        return entity;
    }
}

