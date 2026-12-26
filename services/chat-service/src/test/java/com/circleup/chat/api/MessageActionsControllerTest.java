package com.circleup.chat.api;

import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.chat.config.ChatSecurityConfig;
import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.exception.SecurityErrorHandlers;
import com.circleup.chat.messages.MessageController;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.messages.MessageType;
import com.circleup.chat.messages.PinDuration;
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

@WebMvcTest(MessageController.class)
@Import({ChatSecurityConfig.class, SecurityErrorHandlers.class})
class MessageActionsControllerTest {

    private static final UUID USER_ID = UUID.randomUUID();
    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID TARGET_GROUP = UUID.randomUUID();
    private static final UUID MESSAGE_ID = UUID.randomUUID();
    private static final CurrentUser CURRENT_USER = new CurrentUser(USER_ID, "USER", "IN-KL", "org-1");
    private static final Authentication USER = new UsernamePasswordAuthenticationToken(
            CURRENT_USER, null, List.of(new SimpleGrantedAuthority("ROLE_USER")));
    private static final Instant NOW = Instant.parse("2026-12-25T10:05:00Z");

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private MessageService messageService;

    @Test
    void editReturnsEditedMessageOnChatAndV1PathsAnd403ForOtherSender() throws Exception {
        MessageDto edited = new MessageDto(
                MESSAGE_ID, GROUP, USER_ID, MessageType.TEXT, "edited body",
                NOW, false, null, null, null, NOW, null, null, null, null, null);
        when(messageService.edit(CURRENT_USER, GROUP, MESSAGE_ID, "edited body")).thenReturn(edited);

        mockMvc.perform(patch("/api/chat/groups/" + GROUP + "/messages/" + MESSAGE_ID)
                        .with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\":\"edited body\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.body").value("edited body"))
                .andExpect(jsonPath("$.editedAt").value("2026-12-25T10:05:00Z"));

        when(messageService.edit(CURRENT_USER, GROUP, MESSAGE_ID, "nope"))
                .thenThrow(new ChatException(Reason.FORBIDDEN, "You can only edit your own messages"));
        mockMvc.perform(patch("/api/v1/groups/" + GROUP + "/messages/" + MESSAGE_ID)
                        .with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\":\"nope\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.message").value("You can only edit your own messages"));
    }

    @Test
    void pinUnpinAndFetchPinnedReturnExpectedPayloads() throws Exception {
        MessageDto pinned = new MessageDto(
                MESSAGE_ID, GROUP, USER_ID, MessageType.TEXT, "Gate 2",
                NOW, false, null, null, null, null, null, null, NOW, USER_ID, null, null, NOW.plusSeconds(86_400), null);
        when(messageService.pin(CURRENT_USER, GROUP, MESSAGE_ID, PinDuration.DAY)).thenReturn(pinned);
        when(messageService.pin(CURRENT_USER, GROUP, MESSAGE_ID, PinDuration.ALWAYS)).thenReturn(pinned);
        when(messageService.pinned(USER_ID, GROUP)).thenReturn(List.of(pinned));

        // Without a body, as before durations: the pin stays.
        mockMvc.perform(post("/api/chat/groups/" + GROUP + "/messages/" + MESSAGE_ID + "/pin")
                        .with(authentication(USER)))
                .andExpect(status().isOk());
        mockMvc.perform(post("/api/chat/groups/" + GROUP + "/messages/" + MESSAGE_ID + "/pin")
                        .with(authentication(USER)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"duration\":\"forever\"}"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(post("/api/chat/groups/" + GROUP + "/messages/" + MESSAGE_ID + "/pin")
                        .with(authentication(USER)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"duration\":\"24h\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pinnedUntil").value("2026-12-26T10:05:00Z"))
                .andExpect(jsonPath("$.pinnedAt").value("2026-12-25T10:05:00Z"))
                .andExpect(jsonPath("$.pinnedBy").value(USER_ID.toString()));

        mockMvc.perform(get("/api/chat/groups/" + GROUP + "/pinned")
                        .with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].messageId").value(MESSAGE_ID.toString()));

        MessageDto unpinned = new MessageDto(MESSAGE_ID, GROUP, USER_ID, MessageType.TEXT, "Gate 2", NOW, false);
        when(messageService.unpin(CURRENT_USER, GROUP, MESSAGE_ID)).thenReturn(unpinned);

        mockMvc.perform(delete("/api/chat/groups/" + GROUP + "/messages/" + MESSAGE_ID + "/pin")
                        .with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pinnedAt").doesNotExist());
    }

    @Test
    void forwardReturns201WithForwardedMetadataAnd403WhenTargetNotJoined() throws Exception {
        UUID newId = UUID.randomUUID();
        MessageDto forwarded = new MessageDto(
                newId, TARGET_GROUP, USER_ID, MessageType.TEXT, "Gate 2",
                NOW, false, null, null, null, null, GROUP, MESSAGE_ID, null, null, null);
        when(messageService.forward(CURRENT_USER, GROUP, MESSAGE_ID, TARGET_GROUP)).thenReturn(forwarded);

        mockMvc.perform(post("/api/chat/groups/" + GROUP + "/messages/" + MESSAGE_ID + "/forward")
                        .with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetGroupId\":\"" + TARGET_GROUP + "\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.groupId").value(TARGET_GROUP.toString()))
                .andExpect(jsonPath("$.forwardedFromGroupId").value(GROUP.toString()))
                .andExpect(jsonPath("$.forwardedFromMessageId").value(MESSAGE_ID.toString()));

        when(messageService.forward(CURRENT_USER, GROUP, MESSAGE_ID, TARGET_GROUP))
                .thenThrow(new ChatException(Reason.FORBIDDEN, "You are not a member of this group"));
        mockMvc.perform(post("/api/v1/groups/" + GROUP + "/messages/" + MESSAGE_ID + "/forward")
                        .with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetGroupId\":\"" + TARGET_GROUP + "\"}"))
                .andExpect(status().isForbidden());
    }
}
