package com.circleup.events.api;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.common.security.CurrentUser;
import com.circleup.events.config.EventsSecurityConfig;
import com.circleup.events.events.EventCallController;
import com.circleup.events.events.EventCallMode;
import com.circleup.events.events.EventCallRequest;
import com.circleup.events.events.EventCallResponse;
import com.circleup.events.events.EventCallService;
import com.circleup.events.exception.EventException;
import com.circleup.events.exception.SecurityErrorHandlers;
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

@WebMvcTest(EventCallController.class)
@Import({EventsSecurityConfig.class, SecurityErrorHandlers.class})
class EventCallControllerTest {

    private static final UUID USER_ID = UUID.randomUUID();
    private static final CurrentUser CURRENT = new CurrentUser(USER_ID, "USER", "IN-KL", "org-1");
    private static final Authentication USER = new UsernamePasswordAuthenticationToken(
            CURRENT, null, List.of(new SimpleGrantedAuthority("ROLE_USER")));
    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID EVENT = UUID.randomUUID();
    private static final UUID CALL = UUID.randomUUID();
    private static final String CALL_PATH = "/api/v1/events/" + EVENT + "/call";

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private EventCallService eventCallService;

    @Test
    void startsTheCallOfTheEventAndAnswers201() throws Exception {
        Instant startedAt = Instant.parse("2026-12-24T18:00:00Z");
        when(eventCallService.callGroup(CURRENT, EVENT,
                new EventCallRequest(EventCallMode.CALL, EventCallRequest.CallType.VIDEO)))
                .thenReturn(new EventCallResponse(EVENT, EventCallMode.CALL,
                        new EventCallResponse.Call(CALL, GROUP, "VIDEO", "RINGING", USER_ID, startedAt), null));

        mockMvc.perform(post(CALL_PATH).with(authentication(USER)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"CALL\",\"callType\":\"VIDEO\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.eventId").value(EVENT.toString()))
                .andExpect(jsonPath("$.mode").value("CALL"))
                .andExpect(jsonPath("$.call.callId").value(CALL.toString()))
                .andExpect(jsonPath("$.call.groupId").value(GROUP.toString()))
                .andExpect(jsonPath("$.call.type").value("VIDEO"))
                .andExpect(jsonPath("$.call.status").value("RINGING"))
                .andExpect(jsonPath("$.call.startedBy").value(USER_ID.toString()))
                .andExpect(jsonPath("$.call.startedAt").value("2026-12-24T18:00:00Z"));
    }

    @Test
    void notifiesTheGroupAndAnswers200WithTheCount() throws Exception {
        when(eventCallService.callGroup(CURRENT, EVENT, new EventCallRequest(EventCallMode.NOTIFY, null)))
                .thenReturn(new EventCallResponse(EVENT, EventCallMode.NOTIFY, null, 5));

        mockMvc.perform(post(CALL_PATH).with(authentication(USER)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"NOTIFY\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mode").value("NOTIFY"))
                .andExpect(jsonPath("$.notifiedCount").value(5));
    }

    @Test
    void refusesARequestWithoutAMode() throws Exception {
        mockMvc.perform(post(CALL_PATH).with(authentication(USER)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"callType\":\"AUDIO\"}"))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(eventCallService);
    }

    @Test
    void refusesAModeItDoesNotKnow() throws Exception {
        mockMvc.perform(post(CALL_PATH).with(authentication(USER)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"SHOUT\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Request body is missing or not valid"));
        verifyNoInteractions(eventCallService);
    }

    @Test
    void refusesAnEventIdThatIsNotAUuid() throws Exception {
        mockMvc.perform(post("/api/v1/events/nope/call").with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"mode\":\"CALL\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("eventId is not valid"));
        verifyNoInteractions(eventCallService);
    }

    @Test
    void answersWithTheStatusOfTheRefusal() throws Exception {
        when(eventCallService.callGroup(any(), any(), any())).thenThrow(
                new EventException(EventException.Reason.CONFLICT, "This group already has a call in progress"));

        mockMvc.perform(post(CALL_PATH).with(authentication(USER)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"CALL\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("This group already has a call in progress"))
                .andExpect(jsonPath("$.path").value(CALL_PATH));
    }

    @Test
    void refusesAnonymousCallers() throws Exception {
        mockMvc.perform(post(CALL_PATH).contentType(MediaType.APPLICATION_JSON).content("{\"mode\":\"CALL\"}"))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(eventCallService);
    }
}
