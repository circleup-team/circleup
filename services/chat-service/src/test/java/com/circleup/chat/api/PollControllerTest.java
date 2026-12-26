package com.circleup.chat.api;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.chat.config.ChatSecurityConfig;
import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.exception.SecurityErrorHandlers;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageType;
import com.circleup.chat.messages.SendResult;
import com.circleup.chat.polls.PollController;
import com.circleup.chat.polls.PollDto;
import com.circleup.chat.polls.PollOptionDto;
import com.circleup.chat.polls.PollService;
import com.circleup.common.security.CurrentUser;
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

@WebMvcTest(PollController.class)
@Import({ChatSecurityConfig.class, SecurityErrorHandlers.class})
class PollControllerTest {

    private static final UUID USER_ID = UUID.randomUUID();
    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID MESSAGE_ID = UUID.randomUUID();
    private static final UUID OPT_1 = UUID.randomUUID();
    private static final UUID OPT_2 = UUID.randomUUID();
    private static final CurrentUser CURRENT_USER = new CurrentUser(USER_ID, "USER", "IN-KL", "org-1");
    private static final Authentication USER = new UsernamePasswordAuthenticationToken(
            CURRENT_USER, null, List.of(new SimpleGrantedAuthority("ROLE_USER")));
    private static final String POLLS_V1 = "/api/v1/groups/" + GROUP + "/polls";
    private static final String POLLS_ALIAS = "/api/chat/groups/" + GROUP + "/polls";

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private PollService pollService;

    @Test
    void createPollReturns201OnV1AndAliasRoutes() throws Exception {
        PollDto poll = new PollDto(
                MESSAGE_ID,
                "Dinner?",
                false,
                false,
                List.of(new PollOptionDto(OPT_1, "Pizza", 0, false), new PollOptionDto(OPT_2, "Tacos", 0, false)),
                0);
        MessageDto dto = new MessageDto(
                MESSAGE_ID, GROUP, USER_ID, MessageType.POLL, "Dinner?",
                Instant.parse("2026-12-25T10:00:00Z"), false, null, null, poll);
        when(pollService.create(eq(CURRENT_USER), eq(GROUP), any())).thenReturn(new SendResult(dto, true));

        for (String path : List.of(POLLS_V1, POLLS_ALIAS)) {
            mockMvc.perform(post(path).with(authentication(USER))
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"question\":\"Dinner?\",\"options\":[\"Pizza\",\"Tacos\"],\"allowMultiple\":false}"))
                    .andExpect(status().isCreated())
                    .andExpect(jsonPath("$.messageId").value(MESSAGE_ID.toString()))
                    .andExpect(jsonPath("$.type").value("POLL"))
                    .andExpect(jsonPath("$.poll.question").value("Dinner?"))
                    .andExpect(jsonPath("$.poll.options[0].label").value("Pizza"));
        }
    }

    @Test
    void validationAndAuthorizationFailuresReturnStructuredErrors() throws Exception {
        when(pollService.create(eq(CURRENT_USER), eq(GROUP), any()))
                .thenThrow(new ChatException(Reason.BAD_REQUEST, "Poll must have between 2 and 10 options"));
        mockMvc.perform(post(POLLS_V1).with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"question\":\"Q?\",\"options\":[\"Only one\"]}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Poll must have between 2 and 10 options"));

        when(pollService.vote(eq(CURRENT_USER), eq(GROUP), eq(MESSAGE_ID), any()))
                .thenThrow(new ChatException(Reason.FORBIDDEN, "You are not a member of this group"));
        mockMvc.perform(post(POLLS_ALIAS + "/" + MESSAGE_ID + "/vote").with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"optionId\":\"" + OPT_1 + "\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.message").value("You are not a member of this group"));
    }

    @Test
    void voteAndRemoveVoteReturnUpdatedPollDto() throws Exception {
        PollDto voted = new PollDto(
                MESSAGE_ID,
                "Dinner?",
                true,
                false,
                List.of(new PollOptionDto(OPT_1, "Pizza", 1, true), new PollOptionDto(OPT_2, "Tacos", 0, false)),
                1);
        when(pollService.vote(eq(CURRENT_USER), eq(GROUP), eq(MESSAGE_ID), any())).thenReturn(voted);

        mockMvc.perform(post(POLLS_V1 + "/" + MESSAGE_ID + "/vote").with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"optionId\":\"" + OPT_1 + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalVotes").value(1))
                .andExpect(jsonPath("$.options[0].votedByMe").value(true));

        PollDto cleared = new PollDto(
                MESSAGE_ID,
                "Dinner?",
                true,
                false,
                List.of(new PollOptionDto(OPT_1, "Pizza", 0, false), new PollOptionDto(OPT_2, "Tacos", 0, false)),
                0);
        when(pollService.removeVote(CURRENT_USER, GROUP, MESSAGE_ID)).thenReturn(cleared);

        mockMvc.perform(delete(POLLS_ALIAS + "/" + MESSAGE_ID + "/vote").with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalVotes").value(0));
    }

    @Test
    void unauthenticatedRequestsReturn401() throws Exception {
        mockMvc.perform(post(POLLS_V1)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"question\":\"Q?\",\"options\":[\"A\",\"B\"]}"))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(pollService);
    }
}
