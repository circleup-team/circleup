package com.circleup.events.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.common.rules.RuleScope;
import com.circleup.events.repository.AuditLogRepository;
import com.circleup.events.rules.EffectiveEventRules;
import com.circleup.events.rules.EventRuleCache;
import com.circleup.events.rules.EventRuleRepository;
import com.circleup.events.rules.EventRuleService;
import com.circleup.events.rules.EventRuleValues;
import com.circleup.events.rules.UpdateEventRulesRequest;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.json.JsonMapper;

class EventRuleServiceTest {

    private static final UpdateEventRulesRequest ALL_RULES = new UpdateEventRulesRequest(true, 20, 3);

    private final EventRuleRepository ruleRepository = mock(EventRuleRepository.class);
    private final AuditLogRepository auditLogRepository = mock(AuditLogRepository.class);
    private final EventRuleCache cache = mock(EventRuleCache.class);
    private final EventRuleService service =
            new EventRuleService(ruleRepository, auditLogRepository, cache, JsonMapper.builder().build());

    @BeforeEach
    void nothingStoredOrCached() {
        when(cache.get(any(), any())).thenReturn(Optional.empty());
        when(ruleRepository.findByScopeAndScopeId(any(), any())).thenReturn(Optional.empty());
    }

    @Test
    @Tag("TC-EVT-01")
    void takesEachRuleFromTheNarrowestScopeThatSetsIt() {
        when(cache.get(RuleScope.ORG, "org-1"))
                .thenReturn(Optional.of(new EventRuleValues(null, 50, null)));
        when(cache.get(RuleScope.REGION, "IN-KL"))
                .thenReturn(Optional.of(new EventRuleValues(null, 10, 1)));
        when(cache.get(RuleScope.GLOBAL, "GLOBAL"))
                .thenReturn(Optional.of(new EventRuleValues(false, 20, 3)));

        assertThat(service.getEffectiveRules("org-1", "IN-KL"))
                .isEqualTo(new EffectiveEventRules(false, 50, 1));
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", " "})
    void skipsTheOrgStepForAUserWithoutOrg(String orgId) {
        when(cache.get(RuleScope.REGION, "IN-KL"))
                .thenReturn(Optional.of(new EventRuleValues(false, null, null)));

        assertThat(service.getEffectiveRules(orgId, "IN-KL").eventsEnabled()).isFalse();
        verify(cache, never()).get(eq(RuleScope.ORG), any());
        verify(ruleRepository, never()).findByScopeAndScopeId(eq(RuleScope.ORG), any());
    }

    @Test
    @Tag("TC-EVT-01")
    void keepsAnOverrideOfZeroRemindersInsteadOfFallingBack() {
        when(cache.get(RuleScope.REGION, "IN-KL"))
                .thenReturn(Optional.of(new EventRuleValues(null, null, 0)));

        assertThat(service.getEffectiveRules(null, "IN-KL").maxRemindersPerEvent()).isZero();
    }

    @Test
    void usesTheDocumentedDefaultsIfEvenTheGlobalRowIsMissing() {
        assertThat(service.getEffectiveRules(null, null)).isEqualTo(new EffectiveEventRules(true, 20, 3));
    }

    @ParameterizedTest
    @CsvSource({
            "GROUP, g1",
            "'', g1",
            "GLOBAL, IN-KL",
            "REGION, ' '",
            "ORG, ''"
    })
    void rejectsAnInvalidScope(String scope, String scopeId) {
        assertRejected(scope, scopeId, ALL_RULES);
    }

    @Test
    void rejectsAScopeIdThatDoesNotFitTheColumn() {
        assertRejected("ORG", "x".repeat(129), ALL_RULES);
    }

    @Test
    void rejectsAnIncompleteGlobalUpdateAndAnEmptyOverride() {
        assertRejected("GLOBAL", "GLOBAL", new UpdateEventRulesRequest(true, 20, null));
        assertRejected("REGION", "IN-KL", new UpdateEventRulesRequest(null, null, null));
    }

    private void assertRejected(String scope, String scopeId, UpdateEventRulesRequest request) {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> service.updateRules(UUID.randomUUID(), scope, scopeId, request));
        verifyNoInteractions(auditLogRepository);
        verify(ruleRepository, never()).save(any());
    }
}
