package com.circleup.call.api;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.call.calls.ActiveCallDto;
import com.circleup.call.calls.CallDto;
import com.circleup.call.calls.CallScope;
import com.circleup.call.calls.CallService;
import com.circleup.call.calls.CallStatus;
import com.circleup.call.calls.CallType;
import com.circleup.call.calls.DirectCallController;
import com.circleup.call.config.CallSecurityConfig;
import com.circleup.call.exception.CallException;
import com.circleup.call.exception.SecurityErrorHandlers;
import com.circleup.common.security.CurrentUser;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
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

@WebMvcTest(DirectCallController.class)
@Import({CallSecurityConfig.class, SecurityErrorHandlers.class})
class DirectCallControllerTest {

    private static final UUID USER_ID = UUID.randomUUID();
    private static final UUID TARGET_ID = UUID.randomUUID();
    private static final UUID CONV_ID = UUID.randomUUID();
    private static final Authentication USER = login(new CurrentUser(USER_ID, "USER", "IN-KL", "org-1"));
    private static final String DIRECT_CALLS = "/api/v1/calls/direct";

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private CallService callService;

    @Test
    void startsADirectCallAndReturns201() throws Exception {
        CallDto call = new CallDto(UUID.randomUUID(), null, CallType.VIDEO, CallStatus.RINGING, USER_ID, null,
                Instant.parse("2026-12-25T10:00:00Z"), null, null, CallScope.DIRECT, TARGET_ID, CONV_ID);
        when(callService.startDirectCall(any(CurrentUser.class), eq(TARGET_ID), eq(CallType.VIDEO), eq(CONV_ID)))
                .thenReturn(call);

        mockMvc.perform(post(DIRECT_CALLS).with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"targetUserId":"%s","type":"VIDEO","conversationId":"%s"}
                                """.formatted(TARGET_ID, CONV_ID)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.callId").value(call.callId().toString()))
                .andExpect(jsonPath("$.groupId").isEmpty())
                .andExpect(jsonPath("$.callScope").value("DIRECT"))
                .andExpect(jsonPath("$.targetUserId").value(TARGET_ID.toString()))
                .andExpect(jsonPath("$.conversationId").value(CONV_ID.toString()))
                .andExpect(jsonPath("$.type").value("VIDEO"))
                .andExpect(jsonPath("$.status").value("RINGING"));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "{}",
            "{\"type\":\"AUDIO\"}",
            "{\"targetUserId\":\"" + "11111111-1111-4111-8111-111111111111" + "\"}",
            "{\"targetUserId\":\"not-a-uuid\",\"type\":\"AUDIO\"}",
            "{\"targetUserId\":\"11111111-1111-4111-8111-111111111111\",\"type\":\"SCREEN\"}",
            "{not json"
    })
    void answers400ToAnInvalidDirectCallBody(String body) throws Exception {
        mockMvc.perform(post(DIRECT_CALLS).with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
        verifyNoInteractions(callService);
    }

    @ParameterizedTest
    @EnumSource(CallException.Reason.class)
    void mapsServiceRefusalsToHttpStatuses(CallException.Reason reason) throws Exception {
        when(callService.startDirectCall(any(), any(), any(), any()))
                .thenThrow(new CallException(reason, "Refused"));

        mockMvc.perform(post(DIRECT_CALLS).with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"targetUserId":"%s","type":"AUDIO"}
                                """.formatted(TARGET_ID)))
                .andExpect(status().is(reason.httpStatus().value()))
                .andExpect(jsonPath("$.status").value(reason.httpStatus().value()))
                .andExpect(jsonPath("$.message").value("Refused"))
                .andExpect(jsonPath("$.path").value(DIRECT_CALLS));
    }

    @Test
    void returnsActiveDirectCallOr204() throws Exception {
        ActiveCallDto active = ActiveCallDto.of(
                new CallDto(UUID.randomUUID(), null, CallType.AUDIO, CallStatus.ACTIVE, USER_ID, null,
                        Instant.now(), null, null, CallScope.DIRECT, TARGET_ID, null),
                List.of(USER_ID, TARGET_ID));
        when(callService.getActiveDirectCall(USER_ID, TARGET_ID)).thenReturn(Optional.of(active));

        mockMvc.perform(get(DIRECT_CALLS + "/" + TARGET_ID + "/active").with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.callId").value(active.callId().toString()))
                .andExpect(jsonPath("$.callScope").value("DIRECT"))
                .andExpect(jsonPath("$.targetUserId").value(TARGET_ID.toString()))
                .andExpect(jsonPath("$.participantIds[0]").value(USER_ID.toString()));

        when(callService.getActiveDirectCall(USER_ID, TARGET_ID)).thenReturn(Optional.empty());
        mockMvc.perform(get(DIRECT_CALLS + "/" + TARGET_ID + "/active").with(authentication(USER)))
                .andExpect(status().isNoContent())
                .andExpect(content().string(""));
    }

    @Test
    void rejectsInvalidTargetUserUuidOnActiveLookup() throws Exception {
        mockMvc.perform(get(DIRECT_CALLS + "/not-a-uuid/active").with(authentication(USER)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("targetUserId is not valid"));
        verifyNoInteractions(callService);
    }

    @Test
    void refusesAnonymousCallers() throws Exception {
        mockMvc.perform(post(DIRECT_CALLS).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetUserId\":\"" + TARGET_ID + "\",\"type\":\"AUDIO\"}"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get(DIRECT_CALLS + "/" + TARGET_ID + "/active"))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(callService);
    }

    private static Authentication login(CurrentUser user) {
        return new UsernamePasswordAuthenticationToken(
                user, null, List.of(new SimpleGrantedAuthority("ROLE_" + user.role())));
    }
}
