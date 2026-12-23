package com.circleup.call.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.call.repository.AuditLogRepository;
import com.circleup.call.rules.CallRuleCache;
import com.circleup.call.rules.CallRuleRepository;
import com.circleup.call.rules.CallRuleService;
import com.circleup.call.rules.CallRuleValues;
import com.circleup.call.rules.EffectiveCallRules;
import com.circleup.call.rules.UpdateCallRulesRequest;
import com.circleup.common.rules.RuleScope;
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

class CallRuleServiceTest {

    private static final UpdateCallRulesRequest ALL_RULES = new UpdateCallRulesRequest(true, 8, 60, true);

    private final CallRuleRepository ruleRepository = mock(CallRuleRepository.class);
    private final AuditLogRepository auditLogRepository = mock(AuditLogRepository.class);
    private final CallRuleCache cache = mock(CallRuleCache.class);
    private final CallRuleService service =
            new CallRuleService(ruleRepository, auditLogRepository, cache, JsonMapper.builder().build());

    @BeforeEach
    void nothingStoredOrCached() {
        when(cache.get(any(), any())).thenReturn(Optional.empty());
        when(ruleRepository.findByScopeAndScopeId(any(), any())).thenReturn(Optional.empty());
    }

    @Test
    @Tag("TC-CALL-01")
    void takesEachRuleFromTheNarrowestScopeThatSetsIt() {
        when(cache.get(RuleScope.ORG, "org-1"))
                .thenReturn(Optional.of(new CallRuleValues(null, 12, null, null)));
        when(cache.get(RuleScope.REGION, "IN-KL"))
                .thenReturn(Optional.of(new CallRuleValues(null, 5, 30, null)));
        when(cache.get(RuleScope.GLOBAL, "GLOBAL"))
                .thenReturn(Optional.of(new CallRuleValues(true, 8, 60, false)));

        assertThat(service.getEffectiveRules("org-1", "IN-KL"))
                .isEqualTo(new EffectiveCallRules(true, 12, 30, false));
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", " "})
    void skipsTheOrgStepForAUserWithoutOrg(String orgId) {
        when(cache.get(RuleScope.REGION, "IN-KL"))
                .thenReturn(Optional.of(new CallRuleValues(false, null, null, null)));

        assertThat(service.getEffectiveRules(orgId, "IN-KL").callsEnabled()).isFalse();
        verify(cache, never()).get(eq(RuleScope.ORG), any());
        verify(ruleRepository, never()).findByScopeAndScopeId(eq(RuleScope.ORG), any());
    }

    @Test
    @Tag("TC-CALL-01")
    void usesTheDocumentedDefaultsIfEvenTheGlobalRowIsMissing() {
        assertThat(service.getEffectiveRules(null, null)).isEqualTo(new EffectiveCallRules(true, 8, 60, true));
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
        assertRejected("GLOBAL", "GLOBAL", new UpdateCallRulesRequest(true, 8, null, true));
        assertRejected("REGION", "IN-KL", new UpdateCallRulesRequest(null, null, null, null));
    }

    private void assertRejected(String scope, String scopeId, UpdateCallRulesRequest request) {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> service.updateRules(UUID.randomUUID(), scope, scopeId, request));
        verifyNoInteractions(auditLogRepository);
        verify(ruleRepository, never()).save(any());
    }
}
