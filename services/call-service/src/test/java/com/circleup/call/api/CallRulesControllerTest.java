package com.circleup.call.api;

import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.call.config.CallSecurityConfig;
import com.circleup.call.exception.SecurityErrorHandlers;
import com.circleup.call.rules.CallRuleDto;
import com.circleup.call.rules.CallRuleService;
import com.circleup.call.rules.CallRulesController;
import com.circleup.call.rules.CallRulesListResponse;
import com.circleup.call.rules.EffectiveCallRules;
import com.circleup.call.rules.UpdateCallRulesRequest;
import com.circleup.common.rules.RuleScope;
import com.circleup.common.security.CurrentUser;
import com.circleup.common.security.GatewayHeaderFilter;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(CallRulesController.class)
@Import({CallSecurityConfig.class, SecurityErrorHandlers.class})
class CallRulesControllerTest {

    private static final UUID ADMIN_ID = UUID.randomUUID();
    private static final Authentication ADMIN = login(new CurrentUser(ADMIN_ID, "ADMIN", "IN-KL"));
    private static final Authentication USER = login(new CurrentUser(UUID.randomUUID(), "USER", "IN-KL", "org-1"));

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private CallRuleService ruleService;

    @Test
    void returnsTheEffectiveRulesOfTheCallersOrgAndRegion() throws Exception {
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveCallRules(true, 12, 30, false));

        mockMvc.perform(get("/api/v1/call/rules/effective").with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.callsEnabled").value(true))
                .andExpect(jsonPath("$.maxParticipants").value(12))
                .andExpect(jsonPath("$.maxDurationMinutes").value(30))
                .andExpect(jsonPath("$.videoAllowed").value(false));
    }

    @Test
    void letsAnAdminListAndUpdateRules() throws Exception {
        CallRuleDto rule = new CallRuleDto(
                UUID.randomUUID(), RuleScope.REGION, "IN-KL", null, 5, null, null, ADMIN_ID, Instant.now());
        when(ruleService.listRules()).thenReturn(new CallRulesListResponse(List.of(rule), 1));
        when(ruleService.updateRules(ADMIN_ID, "REGION", "IN-KL", new UpdateCallRulesRequest(null, 5, null, null)))
                .thenReturn(rule);

        mockMvc.perform(get("/api/v1/admin/call/rules").with(authentication(ADMIN)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].maxParticipants").value(5));
        mockMvc.perform(put("/api/v1/admin/call/rules/REGION/IN-KL").with(authentication(ADMIN))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"maxParticipants\":5}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.scope").value("REGION"))
                .andExpect(jsonPath("$.scopeId").value("IN-KL"));
    }

    @Test
    void refusesNonAdminsOnAdminRoutes() throws Exception {
        mockMvc.perform(get("/api/v1/admin/call/rules").with(authentication(USER)))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));
        mockMvc.perform(put("/api/v1/admin/call/rules/REGION/IN-KL").with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"maxParticipants\":5}"))
                .andExpect(status().isForbidden());
        verifyNoInteractions(ruleService);
    }

    @Test
    void refusesAnonymousCallersAndUnverifiedGatewayHeaders() throws Exception {
        mockMvc.perform(get("/api/v1/call/rules/effective"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.path").value("/api/v1/call/rules/effective"));
        mockMvc.perform(get("/api/v1/admin/call/rules")
                        .header(GatewayHeaderFilter.HEADER_USER_ID, ADMIN_ID.toString())
                        .header(GatewayHeaderFilter.HEADER_USER_ROLE, "ADMIN")
                        .header(GatewayHeaderFilter.HEADER_USER_REGION, "IN-KL"))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(ruleService);
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "{\"maxParticipants\":1}",
            "{\"maxDurationMinutes\":0}",
            "{\"callsEnabled\":\"maybe\"}",
            "{not json",
            ""
    })
    void answers400ToAnInvalidBody(String body) throws Exception {
        mockMvc.perform(put("/api/v1/admin/call/rules/REGION/IN-KL").with(authentication(ADMIN))
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
        verifyNoInteractions(ruleService);
    }

    private static Authentication login(CurrentUser user) {
        return new UsernamePasswordAuthenticationToken(
                user, null, List.of(new SimpleGrantedAuthority("ROLE_" + user.role())));
    }
}
