package com.circleup.call.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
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
import com.circleup.call.calls.CallController;
import com.circleup.call.calls.CallDto;
import com.circleup.call.calls.CallService;
import com.circleup.call.calls.CallStatus;
import com.circleup.call.calls.CallType;
import com.circleup.call.calls.StartCallCommand;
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
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(CallController.class)
@Import({CallSecurityConfig.class, SecurityErrorHandlers.class})
class CallControllerTest {

    private static final UUID USER_ID = UUID.randomUUID();
    private static final UUID GROUP = UUID.randomUUID();
    private static final Authentication USER = login(new CurrentUser(USER_ID, "USER", "IN-KL", "org-1"));
    private static final String CALLS = "/api/v1/groups/" + GROUP + "/calls";

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private CallService callService;

    @Test
    void startsACallForTheCallerAndAnswers201() throws Exception {
        CallDto call = new CallDto(UUID.randomUUID(), GROUP, CallType.VIDEO, CallStatus.RINGING, USER_ID, null,
                Instant.parse("2026-12-21T10:00:00Z"), null, null);
        when(callService.startCall(new StartCallCommand(GROUP, USER_ID, CallType.VIDEO, null, "IN-KL", "org-1")))
                .thenReturn(call);

        mockMvc.perform(post(CALLS).with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"type\":\"VIDEO\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.callId").value(call.callId().toString()))
                .andExpect(jsonPath("$.groupId").value(GROUP.toString()))
                .andExpect(jsonPath("$.type").value("VIDEO"))
                .andExpect(jsonPath("$.status").value("RINGING"))
                .andExpect(jsonPath("$.startedBy").value(USER_ID.toString()))
                .andExpect(jsonPath("$.startedAt").value("2026-12-21T10:00:00Z"));
    }

    @Test
    void startsACallToChosenMembers() throws Exception {
        UUID member = UUID.randomUUID();
        when(callService.startCall(any())).thenReturn(new CallDto(
                UUID.randomUUID(), GROUP, CallType.AUDIO, CallStatus.RINGING, USER_ID, null, Instant.now(),
                null, null));

        mockMvc.perform(post(CALLS).with(authentication(USER)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"type\":\"AUDIO\",\"memberIds\":[\"" + member + "\"]}"))
                .andExpect(status().isCreated());

        ArgumentCaptor<StartCallCommand> command = ArgumentCaptor.forClass(StartCallCommand.class);
        verify(callService).startCall(command.capture());
        assertThat(command.getValue().memberIds()).containsExactly(member);
    }

    @Test
    void aClientCannotStartACallForAnEvent() throws Exception {
        when(callService.startCall(any())).thenReturn(new CallDto(
                UUID.randomUUID(), GROUP, CallType.AUDIO, CallStatus.RINGING, USER_ID, null, Instant.now(),
                null, null));

        mockMvc.perform(post(CALLS).with(authentication(USER)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"type\":\"AUDIO\",\"eventId\":\"" + UUID.randomUUID() + "\"}"))
                .andExpect(status().isCreated());

        verify(callService).startCall(new StartCallCommand(GROUP, USER_ID, CallType.AUDIO, null, "IN-KL", "org-1"));
    }

    @ParameterizedTest
    @EnumSource(CallException.Reason.class)
    void answersEachRefusalWithItsStatusAndMessage(CallException.Reason reason) throws Exception {
        when(callService.startCall(any())).thenThrow(new CallException(reason, "Because"));

        mockMvc.perform(post(CALLS).with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"type\":\"AUDIO\"}"))
                .andExpect(status().is(reason.httpStatus().value()))
                .andExpect(jsonPath("$.status").value(reason.httpStatus().value()))
                .andExpect(jsonPath("$.message").value("Because"))
                .andExpect(jsonPath("$.path").value(CALLS));
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "{\"type\":null}", "{\"type\":\"SCREEN\"}", "{not json", ""})
    void answers400ToAnInvalidBody(String body) throws Exception {
        mockMvc.perform(post(CALLS).with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
        verifyNoInteractions(callService);
    }

    @Test
    void answers400ToAGroupIdThatIsNotAUuid() throws Exception {
        mockMvc.perform(post("/api/v1/groups/not-a-uuid/calls").with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"type\":\"AUDIO\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("groupId is not valid"));
        verifyNoInteractions(callService);
    }

    @Test
    void returnsTheActiveCallOr204() throws Exception {
        UUID anna = UUID.randomUUID();
        ActiveCallDto call = ActiveCallDto.of(new CallDto(UUID.randomUUID(), GROUP, CallType.AUDIO, CallStatus.ACTIVE,
                UUID.randomUUID(), null, Instant.now(), null, null), List.of(USER_ID, anna));
        when(callService.getActiveCall(GROUP, USER_ID)).thenReturn(Optional.of(call));

        mockMvc.perform(get(CALLS + "/active").with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.callId").value(call.callId().toString()))
                .andExpect(jsonPath("$.status").value("ACTIVE"))
                .andExpect(jsonPath("$.participantIds[0]").value(USER_ID.toString()))
                .andExpect(jsonPath("$.participantIds[1]").value(anna.toString()))
                .andExpect(jsonPath("$.call").doesNotExist());

        when(callService.getActiveCall(GROUP, USER_ID)).thenReturn(Optional.empty());
        mockMvc.perform(get(CALLS + "/active").with(authentication(USER)))
                .andExpect(status().isNoContent())
                .andExpect(content().string(""));
    }

    @Test
    void refusesAnonymousCallers() throws Exception {
        mockMvc.perform(post(CALLS).contentType(MediaType.APPLICATION_JSON).content("{\"type\":\"AUDIO\"}"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get(CALLS + "/active"))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(callService);
    }

    private static Authentication login(CurrentUser user) {
        return new UsernamePasswordAuthenticationToken(
                user, null, List.of(new SimpleGrantedAuthority("ROLE_" + user.role())));
    }
}
