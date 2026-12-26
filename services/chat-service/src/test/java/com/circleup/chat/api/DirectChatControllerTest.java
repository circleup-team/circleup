package com.circleup.chat.api;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.chat.config.ChatSecurityConfig;
import com.circleup.chat.direct.DirectChatController;
import com.circleup.chat.direct.DirectChatDto;
import com.circleup.chat.direct.DirectChatService;
import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.exception.SecurityErrorHandlers;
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

@WebMvcTest(DirectChatController.class)
@Import({ChatSecurityConfig.class, SecurityErrorHandlers.class})
class DirectChatControllerTest {

    private static final UUID USER_ID = UUID.randomUUID();
    private static final UUID PEER_ID = UUID.randomUUID();
    private static final UUID CONV_ID = UUID.randomUUID();
    private static final Authentication USER = login(new CurrentUser(USER_ID, "USER", "IN-KL", "org-1"));
    private static final String BASE = "/api/v1/chats/direct";

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private DirectChatService directChatService;

    @Test
    void opensCreatesAndListsDirectChats() throws Exception {
        DirectChatDto dto = new DirectChatDto(CONV_ID, PEER_ID, Instant.parse("2026-12-25T10:00:00Z"), true, null);
        when(directChatService.openOrCreate(any(CurrentUser.class), eq(PEER_ID))).thenReturn(dto);
        when(directChatService.listForUser(any(CurrentUser.class))).thenReturn(List.of(dto));
        when(directChatService.getForUser(any(CurrentUser.class), eq(CONV_ID))).thenReturn(dto);

        mockMvc.perform(post(BASE).with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetUserId\":\"" + PEER_ID + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.conversationId").value(CONV_ID.toString()))
                .andExpect(jsonPath("$.peerUserId").value(PEER_ID.toString()))
                .andExpect(jsonPath("$.canSend").value(true));

        mockMvc.perform(get(BASE).with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].conversationId").value(CONV_ID.toString()));

        mockMvc.perform(get(BASE + "/" + CONV_ID).with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.peerUserId").value(PEER_ID.toString()));
    }

    @Test
    void rejectsInvalidBodiesAndAnonymousCallers() throws Exception {
        mockMvc.perform(post(BASE).with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(post(BASE)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetUserId\":\"" + PEER_ID + "\"}"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get(BASE))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(directChatService);
    }

    @Test
    void mapsServiceRefusals() throws Exception {
        when(directChatService.getForUser(any(), eq(CONV_ID)))
                .thenThrow(new ChatException(Reason.FORBIDDEN, DirectChatService.MSG_NOT_PARTICIPANT));

        mockMvc.perform(get(BASE + "/" + CONV_ID).with(authentication(USER)))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.message").value(DirectChatService.MSG_NOT_PARTICIPANT));
    }

    private static Authentication login(CurrentUser user) {
        return new UsernamePasswordAuthenticationToken(
                user, null, List.of(new SimpleGrantedAuthority("ROLE_" + user.role())));
    }
}
