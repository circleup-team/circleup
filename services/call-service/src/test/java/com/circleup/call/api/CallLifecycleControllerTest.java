package com.circleup.call.api;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.call.calls.CallDetailsDto;
import com.circleup.call.calls.CallDto;
import com.circleup.call.calls.CallEndReason;
import com.circleup.call.calls.CallLifecycleController;
import com.circleup.call.calls.CallLifecycleService;
import com.circleup.call.calls.CallStatus;
import com.circleup.call.calls.CallType;
import com.circleup.call.calls.JoinCallRequest;
import com.circleup.call.calls.JoinCallResponse;
import com.circleup.call.calls.ParticipantDto;
import com.circleup.call.calls.RingResponse;
import com.circleup.call.calls.UpdateMediaRequest;
import com.circleup.call.config.CallSecurityConfig;
import com.circleup.call.exception.CallException;
import com.circleup.call.exception.SecurityErrorHandlers;
import com.circleup.common.security.CurrentUser;
import java.time.Instant;
import java.util.List;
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

@WebMvcTest(CallLifecycleController.class)
@Import({CallSecurityConfig.class, SecurityErrorHandlers.class})
class CallLifecycleControllerTest {

    private static final UUID USER_ID = UUID.randomUUID();
    private static final CurrentUser CURRENT_USER = new CurrentUser(USER_ID, "USER", "IN-KL", "org-1");
    private static final Authentication USER = login(CURRENT_USER);
    private static final UUID CALL_ID = UUID.randomUUID();
    private static final UUID GROUP = UUID.randomUUID();
    private static final String CALL = "/api/v1/calls/" + CALL_ID;
    private static final Instant STARTED = Instant.parse("2026-12-21T10:00:00Z");

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private CallLifecycleService lifecycle;

    @Test
    void joiningReturnsTheLiveKitAddressAndToken() throws Exception {
        when(lifecycle.join(CALL_ID, CURRENT_USER, new JoinCallRequest(true, false))).thenReturn(new JoinCallResponse(
                call(CallStatus.ACTIVE, null), "wss://livekit.example.com", "call-abc", "jwt-token",
                Instant.parse("2026-12-21T10:10:00Z"), new ParticipantDto(USER_ID, STARTED, true, false)));

        mockMvc.perform(post(CALL + "/join").with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"muted\":true,\"videoOn\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.url").value("wss://livekit.example.com"))
                .andExpect(jsonPath("$.roomName").value("call-abc"))
                .andExpect(jsonPath("$.token").value("jwt-token"))
                .andExpect(jsonPath("$.tokenExpiresAt").value("2026-12-21T10:10:00Z"))
                .andExpect(jsonPath("$.call.callId").value(CALL_ID.toString()))
                .andExpect(jsonPath("$.call.status").value("ACTIVE"))
                .andExpect(jsonPath("$.participant.userId").value(USER_ID.toString()))
                .andExpect(jsonPath("$.participant.muted").value(true))
                .andExpect(jsonPath("$.participant.videoOn").value(false));
    }

    @Test
    void joiningNeedsNoBody() throws Exception {
        when(lifecycle.join(eq(CALL_ID), eq(CURRENT_USER), any())).thenReturn(new JoinCallResponse(
                call(CallStatus.RINGING, null), "ws://localhost:7880", "call-abc", "t", STARTED,
                new ParticipantDto(USER_ID, STARTED, false, true)));

        mockMvc.perform(post(CALL + "/join").with(authentication(USER)))
                .andExpect(status().isOk());

        verify(lifecycle).join(CALL_ID, CURRENT_USER, null);
    }

    @Test
    void declineLeaveAndEndReturnTheCall() throws Exception {
        when(lifecycle.decline(CALL_ID, USER_ID)).thenReturn(call(CallStatus.RINGING, null));
        when(lifecycle.leave(CALL_ID, USER_ID)).thenReturn(call(CallStatus.ENDED, CallEndReason.EVERYONE_LEFT));
        when(lifecycle.end(CALL_ID, USER_ID)).thenReturn(call(CallStatus.ENDED, CallEndReason.ENDED_BY_USER));

        mockMvc.perform(post(CALL + "/decline").with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("RINGING"))
                .andExpect(jsonPath("$.endReason").doesNotExist());
        mockMvc.perform(post(CALL + "/leave").with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ENDED"))
                .andExpect(jsonPath("$.endReason").value("EVERYONE_LEFT"))
                .andExpect(jsonPath("$.endedAt").value("2026-12-21T10:30:00Z"));
        mockMvc.perform(post(CALL + "/end").with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.endReason").value("ENDED_BY_USER"));
    }

    @Test
    void ringsChosenPeopleOrEveryone() throws Exception {
        UUID other = UUID.randomUUID();
        when(lifecycle.ring(CALL_ID, CURRENT_USER, List.of(other))).thenReturn(new RingResponse(List.of(other)));
        when(lifecycle.ring(CALL_ID, CURRENT_USER, null)).thenReturn(new RingResponse(List.of()));

        mockMvc.perform(post(CALL + "/ring").with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"userIds\":[\"" + other + "\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rungUserIds[0]").value(other.toString()));
        mockMvc.perform(post(CALL + "/ring").with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rungUserIds").isEmpty());
    }

    @Test
    void returnsTheCallWithItsParticipants() throws Exception {
        when(lifecycle.getCall(CALL_ID, USER_ID)).thenReturn(new CallDetailsDto(call(CallStatus.ACTIVE, null),
                List.of(new ParticipantDto(USER_ID, STARTED, false, true))));

        mockMvc.perform(get(CALL).with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.call.groupId").value(GROUP.toString()))
                .andExpect(jsonPath("$.participants[0].userId").value(USER_ID.toString()))
                .andExpect(jsonPath("$.participants[0].videoOn").value(true));
    }

    @Test
    void updatesTheMediaState() throws Exception {
        when(lifecycle.updateMedia(CALL_ID, CURRENT_USER, new UpdateMediaRequest(true, null)))
                .thenReturn(new ParticipantDto(USER_ID, STARTED, true, true));

        mockMvc.perform(patch(CALL + "/media").with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"muted\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.muted").value(true))
                .andExpect(jsonPath("$.videoOn").value(true));
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "{\"muted\":null,\"videoOn\":null}", "{\"muted\":\"loud\"}", "{not json", ""})
    void answers400ToAnInvalidMediaBody(String body) throws Exception {
        mockMvc.perform(patch(CALL + "/media").with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
        verifyNoInteractions(lifecycle);
    }

    @ParameterizedTest
    @EnumSource(CallException.Reason.class)
    void answersEachRefusalWithItsStatusAndMessage(CallException.Reason reason) throws Exception {
        when(lifecycle.leave(CALL_ID, USER_ID)).thenThrow(new CallException(reason, "Because"));

        mockMvc.perform(post(CALL + "/leave").with(authentication(USER)))
                .andExpect(status().is(reason.httpStatus().value()))
                .andExpect(jsonPath("$.message").value("Because"))
                .andExpect(jsonPath("$.path").value(CALL + "/leave"));
    }

    @Test
    void answers400ToACallIdThatIsNotAUuid() throws Exception {
        mockMvc.perform(post("/api/v1/calls/not-a-uuid/join").with(authentication(USER)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("callId is not valid"));
        verifyNoInteractions(lifecycle);
    }

    @Test
    void refusesAnonymousCallers() throws Exception {
        mockMvc.perform(get(CALL)).andExpect(status().isUnauthorized());
        for (String action : List.of("/join", "/decline", "/leave", "/end")) {
            mockMvc.perform(post(CALL + action)).andExpect(status().isUnauthorized());
        }
        mockMvc.perform(patch(CALL + "/media").contentType(MediaType.APPLICATION_JSON).content("{\"muted\":true}"))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(lifecycle);
    }

    private static CallDto call(CallStatus status, CallEndReason endReason) {
        Instant endedAt = status == CallStatus.ENDED ? Instant.parse("2026-12-21T10:30:00Z") : null;
        return new CallDto(CALL_ID, GROUP, CallType.VIDEO, status, USER_ID, null, STARTED, endedAt, endReason);
    }

    private static Authentication login(CurrentUser user) {
        return new UsernamePasswordAuthenticationToken(
                user, null, List.of(new SimpleGrantedAuthority("ROLE_" + user.role())));
    }
}
