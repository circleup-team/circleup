package com.circleup.call.api;

import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.call.calls.AdminCallController;
import com.circleup.call.calls.AdminCallDto;
import com.circleup.call.calls.AdminCallsResponse;
import com.circleup.call.calls.CallService;
import com.circleup.call.calls.CallStatus;
import com.circleup.call.calls.CallType;
import com.circleup.call.config.CallSecurityConfig;
import com.circleup.call.exception.SecurityErrorHandlers;
import com.circleup.common.security.CurrentUser;
import com.circleup.common.security.GatewayHeaderFilter;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(AdminCallController.class)
@Import({CallSecurityConfig.class, SecurityErrorHandlers.class})
class AdminCallControllerTest {

    private static final String ACTIVE = "/api/v1/admin/calls/active";
    private static final UUID ADMIN_ID = UUID.randomUUID();
    private static final Authentication ADMIN = login(new CurrentUser(ADMIN_ID, "ADMIN", "IN-KL"));
    private static final Authentication USER = login(new CurrentUser(UUID.randomUUID(), "USER", "IN-KL", "org-1"));

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private CallService callService;

    @Test
    void listsTheOpenCallsForAnAdmin() throws Exception {
        UUID caller = UUID.randomUUID();
        UUID anna = UUID.randomUUID();
        AdminCallDto call = new AdminCallDto(UUID.randomUUID(), UUID.randomUUID(), CallType.VIDEO, CallStatus.ACTIVE,
                caller, null, "IN-KL", "org-1", Instant.parse("2026-12-23T09:30:00Z"), List.of(caller, anna));
        when(callService.listOpenCalls(CallService.DEFAULT_ADMIN_CALLS))
                .thenReturn(new AdminCallsResponse(List.of(call), 1));

        mockMvc.perform(get(ACTIVE).with(authentication(ADMIN)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].callId").value(call.callId().toString()))
                .andExpect(jsonPath("$.items[0].groupId").value(call.groupId().toString()))
                .andExpect(jsonPath("$.items[0].type").value("VIDEO"))
                .andExpect(jsonPath("$.items[0].status").value("ACTIVE"))
                .andExpect(jsonPath("$.items[0].region").value("IN-KL"))
                .andExpect(jsonPath("$.items[0].orgId").value("org-1"))
                .andExpect(jsonPath("$.items[0].startedAt").value("2026-12-23T09:30:00Z"))
                .andExpect(jsonPath("$.items[0].participantIds.length()").value(2))
                .andExpect(jsonPath("$.items[0].participantIds[1]").value(anna.toString()));
    }

    @Test
    void passesTheLimitOn() throws Exception {
        when(callService.listOpenCalls(25)).thenReturn(new AdminCallsResponse(List.of(), 0));

        mockMvc.perform(get(ACTIVE).param("limit", "25").with(authentication(ADMIN)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(0))
                .andExpect(jsonPath("$.total").value(0));
        verify(callService).listOpenCalls(25);
    }

    @Test
    void answers400ToALimitThatIsNotANumber() throws Exception {
        mockMvc.perform(get(ACTIVE).param("limit", "lots").with(authentication(ADMIN)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("limit is not valid"));
        verifyNoInteractions(callService);
    }

    @Test
    void refusesNonAdminsAnonymousCallersAndUnverifiedGatewayHeaders() throws Exception {
        mockMvc.perform(get(ACTIVE).with(authentication(USER)))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));
        mockMvc.perform(get(ACTIVE))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get(ACTIVE)
                        .header(GatewayHeaderFilter.HEADER_USER_ID, ADMIN_ID.toString())
                        .header(GatewayHeaderFilter.HEADER_USER_ROLE, "ADMIN")
                        .header(GatewayHeaderFilter.HEADER_USER_REGION, "IN-KL"))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(callService);
    }

    private static Authentication login(CurrentUser user) {
        return new UsernamePasswordAuthenticationToken(
                user, null, List.of(new SimpleGrantedAuthority("ROLE_" + user.role())));
    }
}
