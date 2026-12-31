package com.circleup.chat.api;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.chat.config.ChatSecurityConfig;
import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.exception.SecurityErrorHandlers;
import com.circleup.chat.messages.MessageController;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.messages.MessageService.ViewOnceOpenResponse;
import com.circleup.common.security.CurrentUser;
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

@WebMvcTest(MessageController.class)
@Import({ChatSecurityConfig.class, SecurityErrorHandlers.class})
class ViewOnceControllerTest {

    private static final UUID USER_ID = UUID.randomUUID();
    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID MESSAGE_ID = UUID.randomUUID();
    private static final UUID ATTACHMENT_ID = UUID.randomUUID();
    private static final CurrentUser CURRENT_USER = new CurrentUser(USER_ID, "USER", "IN-KL", "org-1");
    private static final Authentication USER = new UsernamePasswordAuthenticationToken(
            CURRENT_USER, null, List.of(new SimpleGrantedAuthority("ROLE_USER")));

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private MessageService messageService;

    @Test
    void openViewOnceReturns200WithOpenedPayload() throws Exception {
        Instant openedAt = Instant.parse("2026-12-31T05:00:00Z");
        when(messageService.openViewOnce(USER_ID, GROUP, MESSAGE_ID))
                .thenReturn(new ViewOnceOpenResponse(MESSAGE_ID, ATTACHMENT_ID, true, openedAt));

        mockMvc.perform(post("/api/v1/groups/{groupId}/messages/{messageId}/view-once/open", GROUP, MESSAGE_ID)
                        .with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.messageId").value(MESSAGE_ID.toString()))
                .andExpect(jsonPath("$.attachmentId").value(ATTACHMENT_ID.toString()))
                .andExpect(jsonPath("$.opened").value(true))
                .andExpect(jsonPath("$.openedAt").value("2026-12-31T05:00:00Z"));

        verify(messageService).openViewOnce(USER_ID, GROUP, MESSAGE_ID);
    }

    @Test
    void openViewOnceAlsoMatchesLegacyChatPrefixAndPropagatesForbidden() throws Exception {
        when(messageService.openViewOnce(any(), any(), any()))
                .thenThrow(new ChatException(Reason.FORBIDDEN, "The sender cannot open their own one-time media"));

        mockMvc.perform(post("/api/chat/groups/{groupId}/messages/{messageId}/view-once/open", GROUP, MESSAGE_ID)
                        .with(authentication(USER)))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.message").value("The sender cannot open their own one-time media"));
    }

    @Test
    void openViewOnceRequiresAuthentication() throws Exception {
        mockMvc.perform(post("/api/v1/groups/{groupId}/messages/{messageId}/view-once/open", GROUP, MESSAGE_ID))
                .andExpect(status().isUnauthorized());
    }
}
