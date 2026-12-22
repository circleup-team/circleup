package com.circleup.location.rules;

import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.circleup.common.rules.RuleScope;
import com.circleup.common.security.CurrentUser;
import com.circleup.location.config.LocationSecurityConfig;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

@WebMvcTest(LocationRulesController.class)
@Import({LocationSecurityConfig.class, LocationExceptionHandler.class})
class LocationRulesControllerTest {
    private static final String ADMIN = "/api/v1/admin/location/rules";
    private static final String EFFECTIVE = "/api/v1/location/rules/effective";
    private static final String URL = ADMIN + "/ORG/team";
    private final UUID id = UUID.randomUUID();
    @Autowired MockMvc mvc;
    @MockitoBean LocationRuleService service;

    private RequestPostProcessor as(String role) {
        return authentication(new UsernamePasswordAuthenticationToken(new CurrentUser(id, role, "south", "team"),
                null, List.of(new SimpleGrantedAuthority("ROLE_" + role))));
    }

    @Test
    void anonymousAndForgedHeadersFailClosed() throws Exception {
        mvc.perform(get(EFFECTIVE)).andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("UNAUTHORIZED"));
        mvc.perform(get(ADMIN).header("X-User-Id", id).header("X-User-Role", "ADMIN")
                .header("X-User-Region", "south")).andExpect(status().isUnauthorized());
        mvc.perform(put(URL).contentType("application/json").content("{}")).andExpect(status().isUnauthorized());
        verifyNoInteractions(service);
    }

    @Test
    void usesPrincipalAndRejectsUserAdminAccess() throws Exception {
        when(service.effective("team", "south")).thenReturn(new LocationRuleValues(false, 180, 4));
        mvc.perform(get(EFFECTIVE).param("orgId", "other").with(as("USER")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.locationEnabled").value(false))
                .andExpect(jsonPath("$.maxLiveShareDurationMinutes").value(180))
                .andExpect(jsonPath("$.minSecondsBetweenUpdates").value(4));
        mvc.perform(get(ADMIN).with(as("USER"))).andExpect(status().isForbidden());
        mvc.perform(put(URL).with(as("USER")).contentType("application/json").content("{}"))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("FORBIDDEN"));
    }

    @Test
    void listsAndReplacesAsAuthenticatedAdmin() throws Exception {
        var values = new LocationRuleValues(false, null, null);
        var row = new LocationRuleDto(UUID.randomUUID(), RuleScope.ORG, "team", values, id, Instant.now());
        when(service.listRules()).thenReturn(List.of(row));
        when(service.update(id, "ORG", "team", values)).thenReturn(row);
        mvc.perform(get(ADMIN).with(as("ADMIN"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].scopeId").value("team"));
        mvc.perform(put(URL).with(as("ADMIN")).contentType("application/json").content("{\"locationEnabled\":false}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.updatedBy").value(id.toString()))
                .andExpect(jsonPath("$.values.locationEnabled").value(false));
    }

    @Test
    void badBodiesFollowSharedErrorContract() throws Exception {
        for (String body : List.of("{", "{\"maxLiveShareDurationMinutes\":0}", "{\"minSecondsBetweenUpdates\":-1}",
                "{\"minSecondsBetweenUpdates\":2.5}", "{\"unknown\":false}")) {
            mvc.perform(put(URL).with(as("ADMIN")).contentType("application/json").content(body))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.status").value(400))
                    .andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
                    .andExpect(jsonPath("$.timestamp").exists()).andExpect(jsonPath("$.message").exists())
                    .andExpect(jsonPath("$.error").exists()).andExpect(jsonPath("$.path").value(URL));
        }
        verifyNoInteractions(service);
    }
}
