package com.circleup.auth.api;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.auth.config.AuthSecurityConfig;
import com.circleup.auth.exception.AuthExceptionHandler;
import com.circleup.auth.exception.SecurityApiErrorHandlers;
import com.circleup.auth.rules.AuthRuleDto;
import com.circleup.auth.rules.AuthRuleService;
import com.circleup.auth.rules.AuthRulesController;
import com.circleup.auth.rules.AuthRulesListResponse;
import com.circleup.auth.rules.EffectiveAuthRulesResponse;
import com.circleup.auth.rules.UpdateAuthRulesRequest;
import com.circleup.common.rules.RuleScope;
import com.circleup.common.security.CurrentUser;
import com.circleup.common.security.GatewayHeaderFilter;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(AuthRulesController.class)
@Import({AuthSecurityConfig.class, AuthExceptionHandler.class, SecurityApiErrorHandlers.class})
class AuthRulesControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private AuthRuleService authRuleService;

    @Test
    void rejectsUnauthenticatedAndSpoofedGatewayHeaderRequestsFailClosed() throws Exception {
        mockMvc.perform(get("/api/v1/auth/rules/effective"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401));

        mockMvc.perform(get("/api/v1/admin/auth/rules"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401));

        // Direct external client spoofing X-User-* headers must be rejected fail-closed.
        mockMvc.perform(get("/api/v1/admin/auth/rules")
                        .header(GatewayHeaderFilter.HEADER_USER_ID, UUID.randomUUID().toString())
                        .header(GatewayHeaderFilter.HEADER_USER_ROLE, "ADMIN")
                        .header(GatewayHeaderFilter.HEADER_USER_REGION, "in-south"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401));
    }

    @Test
    void allowsAuthenticatedUserToReadEffectiveRulesButDeniesAdminEndpoints() throws Exception {
        UUID userId = UUID.randomUUID();
        Authentication userAuth = authFor(new CurrentUser(userId, "USER", "in-south", "org-1"));
        when(authRuleService.getEffectiveRules("org-1", "in-south"))
                .thenReturn(new EffectiveAuthRulesResponse(15, 95, true, "org-1", "in-south"));

        mockMvc.perform(get("/api/v1/auth/rules/effective").with(authentication(userAuth)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.minAge").value(15))
                .andExpect(jsonPath("$.maxAge").value(95))
                .andExpect(jsonPath("$.registrationEnabled").value(true))
                .andExpect(jsonPath("$.orgId").value("org-1"))
                .andExpect(jsonPath("$.region").value("in-south"));

        mockMvc.perform(get("/api/v1/admin/auth/rules").with(authentication(userAuth)))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));

        mockMvc.perform(put("/api/v1/admin/auth/rules/GLOBAL/GLOBAL")
                        .with(authentication(userAuth))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"minAge\":14,\"maxAge\":100,\"registrationEnabled\":true}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));
    }

    @Test
    void allowsAdminToListAndUpdateRulesAndReturnsApiErrorOnInvalidBody() throws Exception {
        UUID adminId = UUID.randomUUID();
        Authentication adminAuth = authFor(new CurrentUser(adminId, "ADMIN", "in-south", null));
        Instant updatedAt = Instant.parse("2026-12-20T11:00:00Z");

        AuthRuleDto globalDto = new AuthRuleDto(
                UUID.randomUUID(), RuleScope.GLOBAL, "GLOBAL", 13, 100, true, null, updatedAt
        );
        when(authRuleService.listAllRules())
                .thenReturn(new AuthRulesListResponse(List.of(globalDto), 1));

        mockMvc.perform(get("/api/v1/admin/auth/rules").with(authentication(adminAuth)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].scope").value("GLOBAL"))
                .andExpect(jsonPath("$.items[0].minAge").value(13))
                .andExpect(jsonPath("$.items[0].maxAge").value(100));

        AuthRuleDto regionDto = new AuthRuleDto(
                UUID.randomUUID(), RuleScope.REGION, "in-south", 16, 85, false, adminId, updatedAt
        );
        when(authRuleService.updateRule(
                eq(adminId),
                eq("REGION"),
                eq("in-south"),
                any(UpdateAuthRulesRequest.class)
        )).thenReturn(regionDto);

        mockMvc.perform(put("/api/v1/admin/auth/rules/REGION/in-south")
                        .with(authentication(adminAuth))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"minAge\":16,\"maxAge\":85,\"registrationEnabled\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.scope").value("REGION"))
                .andExpect(jsonPath("$.scopeId").value("in-south"))
                .andExpect(jsonPath("$.minAge").value(16))
                .andExpect(jsonPath("$.registrationEnabled").value(false));

        // Bean validation failure returns shared ApiError 400 payload.
        mockMvc.perform(put("/api/v1/admin/auth/rules/GLOBAL/GLOBAL")
                        .with(authentication(adminAuth))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"minAge\":0,\"maxAge\":100,\"registrationEnabled\":true}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.fieldErrors[0].field").value("minAge"));
    }

    private static Authentication authFor(CurrentUser user) {
        return new UsernamePasswordAuthenticationToken(
                user,
                null,
                List.of(new SimpleGrantedAuthority("ROLE_" + user.role()))
        );
    }
}

