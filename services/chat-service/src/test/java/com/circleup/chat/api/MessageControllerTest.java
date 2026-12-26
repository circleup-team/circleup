package com.circleup.chat.api;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.chat.config.ChatSecurityConfig;
import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.SecurityErrorHandlers;
import com.circleup.chat.messages.MessageController;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageHistoryResponse;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.messages.MessageType;
import com.circleup.chat.messages.SendResult;
import com.circleup.common.security.CurrentUser;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(MessageController.class)
@Import({ChatSecurityConfig.class, SecurityErrorHandlers.class})
class MessageControllerTest {

    private static final UUID USER_ID = UUID.randomUUID();
    private static final UUID GROUP = UUID.randomUUID();
    private static final CurrentUser CURRENT_USER = new CurrentUser(USER_ID, "USER", "IN-KL", "org-1");
    private static final Authentication USER = new UsernamePasswordAuthenticationToken(
            CURRENT_USER, null, List.of(new SimpleGrantedAuthority("ROLE_USER")));
    private static final String MESSAGES = "/api/v1/groups/" + GROUP + "/messages";
    private static final MessageDto MESSAGE = new MessageDto(UUID.randomUUID(), GROUP, USER_ID, MessageType.TEXT,
            "hello", Instant.parse("2026-12-24T09:30:00Z"), false);

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private MessageService messageService;

    @Test
    void sendAnswers201WithTheNewMessage() throws Exception {
        UUID clientId = UUID.randomUUID();
        when(messageService.send(CURRENT_USER, GROUP, "hello", clientId)).thenReturn(new SendResult(MESSAGE, true));

        mockMvc.perform(post(MESSAGES).with(authentication(USER)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\":\"hello\",\"clientMessageId\":\"" + clientId + "\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.messageId").value(MESSAGE.messageId().toString()))
                .andExpect(jsonPath("$.groupId").value(GROUP.toString()))
                .andExpect(jsonPath("$.senderId").value(USER_ID.toString()))
                .andExpect(jsonPath("$.type").value("TEXT"))
                .andExpect(jsonPath("$.body").value("hello"))
                .andExpect(jsonPath("$.createdAt").value("2026-12-24T09:30:00Z"))
                .andExpect(jsonPath("$.deleted").value(false));
    }

    @Test
    void aRetriedSendAnswers200() throws Exception {
        when(messageService.send(eq(CURRENT_USER), eq(GROUP), eq("hello"), any()))
                .thenReturn(new SendResult(MESSAGE, false));

        mockMvc.perform(post(MESSAGES).with(authentication(USER)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\":\"hello\",\"clientMessageId\":\"" + UUID.randomUUID() + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.messageId").value(MESSAGE.messageId().toString()));
    }

    @ParameterizedTest
    @EnumSource(ChatException.Reason.class)
    void answersEachRefusalWithItsStatusAndMessage(ChatException.Reason reason) throws Exception {
        when(messageService.send(any(), any(), any(), any())).thenThrow(new ChatException(reason, "Because"));

        mockMvc.perform(post(MESSAGES).with(authentication(USER)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\":\"hi\"}"))
                .andExpect(status().is(reason.httpStatus().value()))
                .andExpect(jsonPath("$.message").value("Because"))
                .andExpect(jsonPath("$.path").value(MESSAGES));
    }

    @Test
    void answers400ToABodyThatIsNotJsonOrAClientIdThatIsNotAUuid() throws Exception {
        for (String body : new String[]{"{not json", "", "{\"body\":\"hi\",\"clientMessageId\":\"abc\"}"}) {
            mockMvc.perform(post(MESSAGES).with(authentication(USER))
                            .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isBadRequest());
        }
        verifyNoInteractions(messageService);
    }

    @Test
    void answers400ToAGroupIdThatIsNotAUuid() throws Exception {
        mockMvc.perform(get("/api/v1/groups/goa/messages").with(authentication(USER)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("groupId is not valid"));
    }

    @Test
    void answers401WithoutASignedInUser() throws Exception {
        mockMvc.perform(get(MESSAGES)).andExpect(status().isUnauthorized());
        mockMvc.perform(post(MESSAGES).contentType(MediaType.APPLICATION_JSON).content("{\"body\":\"hi\"}"))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(messageService);
    }

    @Test
    void historyPassesTheCursorAndLimit() throws Exception {
        UUID before = UUID.randomUUID();
        when(messageService.history(USER_ID, GROUP, before, 20))
                .thenReturn(new MessageHistoryResponse(List.of(MESSAGE), true, MESSAGE.messageId()));

        mockMvc.perform(get(MESSAGES).param("before", before.toString()).param("limit", "20")
                        .with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].body").value("hello"))
                .andExpect(jsonPath("$.hasMore").value(true))
                .andExpect(jsonPath("$.nextBefore").value(MESSAGE.messageId().toString()));
    }

    @Test
    void historyWithoutParametersAsksForTheNewestPage() throws Exception {
        when(messageService.history(eq(USER_ID), eq(GROUP), isNull(), isNull()))
                .thenReturn(new MessageHistoryResponse(List.of(), false, null));

        mockMvc.perform(get(MESSAGES).with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items").isEmpty())
                .andExpect(jsonPath("$.hasMore").value(false));
        verify(messageService).history(USER_ID, GROUP, null, null);
    }

    @Test
    void deleteAnswers200WithTheMessageWithoutItsText() throws Exception {
        MessageDto deleted = new MessageDto(MESSAGE.messageId(), GROUP, USER_ID, MessageType.TEXT, null,
                MESSAGE.createdAt(), true);
        when(messageService.delete(USER_ID, GROUP, MESSAGE.messageId())).thenReturn(deleted);

        mockMvc.perform(delete(MESSAGES + "/" + MESSAGE.messageId()).with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.deleted").value(true))
                .andExpect(jsonPath("$.body").doesNotExist());
    }

    @Test
    void deleteOfSomeoneElsesMessageAnswers403() throws Exception {
        UUID theirs = UUID.randomUUID();
        when(messageService.delete(USER_ID, GROUP, theirs)).thenThrow(
                new ChatException(ChatException.Reason.FORBIDDEN, "You can only delete your own messages"));

        mockMvc.perform(delete(MESSAGES + "/" + theirs).with(authentication(USER)))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.message").value("You can only delete your own messages"));
    }

    @Test
    void deleteNeedsASignedInUser() throws Exception {
        mockMvc.perform(delete(MESSAGES + "/" + UUID.randomUUID())).andExpect(status().isUnauthorized());
        verifyNoInteractions(messageService);
    }
}
