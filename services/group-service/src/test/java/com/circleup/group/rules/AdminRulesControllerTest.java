package com.circleup.group.rules;

import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.common.error.GlobalExceptionHandler;
import com.circleup.common.rules.RuleScope;
import com.circleup.common.rules.RuleSet;
import com.circleup.common.security.CurrentUser;
import io.grpc.Status;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.method.annotation.AuthenticationPrincipalArgumentResolver;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class AdminRulesControllerTest {

    private static final Instant FIXED_INSTANT = Instant.parse("2026-12-21T08:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_INSTANT, ZoneOffset.UTC);

    private RulesService rulesService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        rulesService = mock(RulesService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(new AdminRulesController(rulesService))
                .setControllerAdvice(new GlobalExceptionHandler(FIXED_CLOCK))
                .setCustomArgumentResolvers(new AuthenticationPrincipalArgumentResolver())
                .build();
    }

    @AfterEach
    void clearSecurityContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void getRulesReturnsStoredRuleForScope() throws Exception {
        UUID ruleId = UUID.randomUUID();
        RuleResponse response = new RuleResponse(
                ruleId, RuleScope.GLOBAL, null, RuleSet.DEFAULT, 1, null, FIXED_INSTANT, FIXED_INSTANT
        );
        when(rulesService.getRules(RuleScope.GLOBAL, null)).thenReturn(response);

        mockMvc.perform(get("/api/admin/rules").param("scope", "GLOBAL"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(ruleId.toString()))
                .andExpect(jsonPath("$.scope").value("GLOBAL"))
                .andExpect(jsonPath("$.version").value(1))
                .andExpect(jsonPath("$.rules.maxGroupSize").value(50));
    }

    @Test
    void getRulesReturnsBadRequestForInvalidScope() throws Exception {
        mockMvc.perform(get("/api/admin/rules").param("scope", "INVALID"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.timestamp").value(FIXED_INSTANT.toString()))
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.error").value("Bad Request"))
                .andExpect(jsonPath("$.path").value("/api/admin/rules"));
    }

    @Test
    void getRulesReturnsNotFoundWhenScopeDoesNotExist() throws Exception {
        when(rulesService.getRules(RuleScope.ORG, "org-missing"))
                .thenThrow(Status.NOT_FOUND.withDescription("Rules not found for scope ORG:org-missing").asRuntimeException());

        mockMvc.perform(get("/api/admin/rules").param("scope", "ORG").param("scopeId", "org-missing"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status").value(404))
                .andExpect(jsonPath("$.message").value("Rules not found for scope ORG:org-missing"))
                .andExpect(jsonPath("$.path").value("/api/admin/rules"));
    }

    @Test
    void updateRulesUsesAuthenticatedPrincipalAndReturnsUpdatedRule() throws Exception {
        UUID adminId = UUID.randomUUID();
        UUID ruleId = UUID.randomUUID();
        CurrentUser admin = new CurrentUser(adminId, "ADMIN", "EU", null);
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
                admin, null, List.of(new SimpleGrantedAuthority("ROLE_ADMIN"))
        ));

        RuleSet orgRules = RuleSet.builder().maxGroupSize(25).minAge(18).build();
        RuleResponse saved = new RuleResponse(
                ruleId, RuleScope.ORG, "org-1", orgRules, 1, adminId, FIXED_INSTANT, FIXED_INSTANT
        );
        when(rulesService.updateRules(RuleScope.ORG, "org-1", orgRules, adminId)).thenReturn(saved);

        mockMvc.perform(put("/api/admin/rules")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "scope": "ORG",
                                  "scopeId": "org-1",
                                  "rules": {
                                    "maxGroupSize": 25,
                                    "minAge": 18
                                  }
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(ruleId.toString()))
                .andExpect(jsonPath("$.scope").value("ORG"))
                .andExpect(jsonPath("$.scopeId").value("org-1"))
                .andExpect(jsonPath("$.updatedBy").value(adminId.toString()))
                .andExpect(jsonPath("$.rules.maxGroupSize").value(25));

        verify(rulesService).updateRules(RuleScope.ORG, "org-1", orgRules, adminId);
    }

    @Test
    void updateRulesReturnsValidationErrorWhenRequiredFieldsMissing() throws Exception {
        mockMvc.perform(put("/api/admin/rules")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.message").value("Validation failed"))
                .andExpect(jsonPath("$.fieldErrors[*].field", containsInAnyOrder("scope", "rules")));
    }

    @Test
    void updateRulesReturnsBadRequestWhenActorIdMissing() throws Exception {
        mockMvc.perform(put("/api/admin/rules")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "scope": "ORG",
                                  "scopeId": "org-1",
                                  "rules": {
                                    "maxGroupSize": 25
                                  }
                                }
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.message").value("Authenticated actorId is required"));
    }

    @Test
    void getEffectiveRulesReturnsResolvedRuleSet() throws Exception {
        RuleSet effective = new RuleSet(2, 25, 18, 120, 5, 8);
        when(rulesService.getEffectiveRules("org-1", "EU")).thenReturn(effective);

        mockMvc.perform(get("/api/rules/effective")
                        .param("orgId", "org-1")
                        .param("regionId", "EU"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.maxGroupSize").value(25))
                .andExpect(jsonPath("$.minAge").value(18))
                .andExpect(jsonPath("$.maxImageMb").value(5));
    }

    @Test
    void updateRulesReturnsBadRequestWhenMergedMinExceedsMax() throws Exception {
        UUID adminId = UUID.randomUUID();
        CurrentUser admin = new CurrentUser(adminId, "ADMIN", "EU", null);
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
                admin, null, List.of(new SimpleGrantedAuthority("ROLE_ADMIN"))
        ));

        RuleSet invalidOrgOverride = RuleSet.builder().maxGroupSize(1).build();
        when(rulesService.updateRules(RuleScope.ORG, "org-1", invalidOrgOverride, adminId))
                .thenThrow(new IllegalArgumentException(
                        "ORG:org-1 rules conflict with GLOBAL defaults: minGroupSize (2) must be <= maxGroupSize (1)"
                ));

        mockMvc.perform(put("/api/admin/rules")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "scope": "ORG",
                                  "scopeId": "org-1",
                                  "rules": {
                                    "maxGroupSize": 1
                                  }
                                }
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.error").value("Bad Request"))
                .andExpect(jsonPath("$.message")
                        .value("ORG:org-1 rules conflict with GLOBAL defaults: minGroupSize (2) must be <= maxGroupSize (1)"))
                .andExpect(jsonPath("$.path").value("/api/admin/rules"));
    }
}
