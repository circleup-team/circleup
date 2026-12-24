package com.circleup.chat.api;

import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.chat.config.ChatSecurityConfig;
import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.SecurityErrorHandlers;
import com.circleup.chat.reads.ChatReadController;
import com.circleup.chat.reads.ChatReadService;
import com.circleup.chat.reads.UnreadCountResponse;
import com.circleup.common.security.CurrentUser;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Tag;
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

@WebMvcTest(ChatReadController.class)
@Import({ChatSecurityConfig.class, SecurityErrorHandlers.class})
class ChatReadControllerTest {

    private static final UUID USER_ID = UUID.randomUUID();
    private static final UUID GROUP = UUID.randomUUID();
    private static final Authentication USER = new UsernamePasswordAuthenticationToken(
            new CurrentUser(USER_ID, "USER", "IN-KL", "org-1"), null, List.of(new SimpleGrantedAuthority("ROLE_USER")));
    private static final String MESSAGES = "/api/v1/groups/" + GROUP + "/messages";

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private ChatReadService readService;

    @Test

    @Tag("TC-CHAT-06")
    void unreadReturnsTheCount() throws Exception {
        UUID last = UUID.randomUUID();
        when(readService.unread(USER_ID, GROUP)).thenReturn(new UnreadCountResponse(GROUP, 4, last));

        mockMvc.perform(get(MESSAGES + "/unread").with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.groupId").value(GROUP.toString()))
                .andExpect(jsonPath("$.unreadCount").value(4))
                .andExpect(jsonPath("$.lastReadMessageId").value(last.toString()));
    }

    @Test

    @Tag("TC-CHAT-06")
    void markReadPassesTheMessageAndReturnsTheNewCount() throws Exception {
        UUID message = UUID.randomUUID();
        when(readService.markRead(USER_ID, GROUP, message)).thenReturn(new UnreadCountResponse(GROUP, 0, message));

        mockMvc.perform(put(MESSAGES + "/read").with(authentication(USER)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"messageId\":\"" + message + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.unreadCount").value(0));
    }

    @Test
    void markReadOfAMessageOfAnotherGroupAnswers404() throws Exception {
        UUID message = UUID.randomUUID();
        when(readService.markRead(USER_ID, GROUP, message)).thenThrow(
                new ChatException(ChatException.Reason.NOT_FOUND, "There is no such message in this group"));

        mockMvc.perform(put(MESSAGES + "/read").with(authentication(USER)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"messageId\":\"" + message + "\"}"))
                .andExpect(status().isNotFound());
    }

    @Test
    void needsASignedInUser() throws Exception {
        mockMvc.perform(get(MESSAGES + "/unread")).andExpect(status().isUnauthorized());
        verifyNoInteractions(readService);
    }
}
