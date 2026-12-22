package com.circleup.events.api;

import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.common.rules.RuleScope;
import com.circleup.common.security.CurrentUser;
import com.circleup.common.security.GatewayHeaderFilter;
import com.circleup.events.config.EventsSecurityConfig;
import com.circleup.events.exception.SecurityErrorHandlers;
import com.circleup.events.rules.EffectiveEventRules;
import com.circleup.events.rules.EventRuleDto;
import com.circleup.events.rules.EventRuleService;
import com.circleup.events.rules.EventRulesController;
import com.circleup.events.rules.EventRulesListResponse;
import com.circleup.events.rules.UpdateEventRulesRequest;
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

@WebMvcTest(EventRulesController.class)
@Import({EventsSecurityConfig.class, SecurityErrorHandlers.class})
class EventRulesControllerTest {

    private static final UUID ADMIN_ID = UUID.randomUUID();
    private static final Authentication ADMIN = login(new CurrentUser(ADMIN_ID, "ADMIN", "IN-KL"));
    private static final Authentication USER = login(new CurrentUser(UUID.randomUUID(), "USER", "IN-KL", "org-1"));

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private EventRuleService ruleService;

    @Test
    void returnsTheEffectiveRulesOfTheCallersOrgAndRegion() throws Exception {
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveEventRules(true, 50, 0));

        mockMvc.perform(get("/api/v1/events/rules/effective").with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.eventsEnabled").value(true))
                .andExpect(jsonPath("$.maxUpcomingEventsPerGroup").value(50))
                .andExpect(jsonPath("$.maxRemindersPerEvent").value(0));
    }

    @Test
    void letsAnAdminListAndUpdateRules() throws Exception {
        EventRuleDto rule = new EventRuleDto(
                UUID.randomUUID(), RuleScope.REGION, "IN-KL", null, 10, null, ADMIN_ID, Instant.now());
        when(ruleService.listRules()).thenReturn(new EventRulesListResponse(List.of(rule), 1));
        when(ruleService.updateRules(ADMIN_ID, "REGION", "IN-KL", new UpdateEventRulesRequest(null, 10, null)))
                .thenReturn(rule);

        mockMvc.perform(get("/api/v1/admin/events/rules").with(authentication(ADMIN)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].maxUpcomingEventsPerGroup").value(10));
        mockMvc.perform(put("/api/v1/admin/events/rules/REGION/IN-KL").with(authentication(ADMIN))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"maxUpcomingEventsPerGroup\":10}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.scope").value("REGION"))
                .andExpect(jsonPath("$.scopeId").value("IN-KL"));
    }

    @Test
    void answers400WhenTheServiceRejectsTheScope() throws Exception {
        UpdateEventRulesRequest request = new UpdateEventRulesRequest(true, null, null);
        when(ruleService.updateRules(ADMIN_ID, "GROUP", "g1", request))
                .thenThrow(new IllegalArgumentException("scope must be GLOBAL, REGION or ORG"));

        mockMvc.perform(put("/api/v1/admin/events/rules/GROUP/g1").with(authentication(ADMIN))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"eventsEnabled\":true}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
    }

    @Test
    void refusesNonAdminsOnAdminRoutes() throws Exception {
        mockMvc.perform(get("/api/v1/admin/events/rules").with(authentication(USER)))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));
        mockMvc.perform(put("/api/v1/admin/events/rules/REGION/IN-KL").with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"maxUpcomingEventsPerGroup\":10}"))
                .andExpect(status().isForbidden());
        verifyNoInteractions(ruleService);
    }

    @Test
    void refusesAnonymousCallersAndUnverifiedGatewayHeaders() throws Exception {
        mockMvc.perform(get("/api/v1/events/rules/effective"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.path").value("/api/v1/events/rules/effective"));
        mockMvc.perform(get("/api/v1/admin/events/rules")
                        .header(GatewayHeaderFilter.HEADER_USER_ID, ADMIN_ID.toString())
                        .header(GatewayHeaderFilter.HEADER_USER_ROLE, "ADMIN")
                        .header(GatewayHeaderFilter.HEADER_USER_REGION, "IN-KL"))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(ruleService);
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "{\"maxUpcomingEventsPerGroup\":0}",
            "{\"maxRemindersPerEvent\":-1}",
            "{\"eventsEnabled\":\"maybe\"}",
            "{not json",
            ""
    })
    void answers400ToAnInvalidBody(String body) throws Exception {
        mockMvc.perform(put("/api/v1/admin/events/rules/REGION/IN-KL").with(authentication(ADMIN))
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
