package com.circleup.chat.api;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.chat.config.ChatSecurityConfig;
import com.circleup.chat.exception.SecurityErrorHandlers;
import com.circleup.chat.slowmode.ChatAccessResponse;
import com.circleup.chat.slowmode.SlowModeController;
import com.circleup.chat.slowmode.SlowModeQueueDto;
import com.circleup.chat.slowmode.SlowModeQueueService;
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

@WebMvcTest(SlowModeController.class)
@Import({ChatSecurityConfig.class, SecurityErrorHandlers.class})
class SlowModeControllerTest {

    private static final UUID USER_ID = UUID.randomUUID();
    private static final UUID GROUP_ID = UUID.randomUUID();
    private static final UUID QUEUE_ID = UUID.randomUUID();
    private static final Instant NOW = Instant.parse("2026-12-28T12:00:00Z");
    private static final Authentication USER = new UsernamePasswordAuthenticationToken(
            new CurrentUser(USER_ID, "USER", "IN-KL", "org-1"),
            null,
            List.of(new SimpleGrantedAuthority("ROLE_USER")));

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private SlowModeQueueService slowModeQueueService;

    @Test
    void accessAndQueueEndpointsReturnExpectedContracts() throws Exception {
        SlowModeQueueDto item = new SlowModeQueueDto(
                QUEUE_ID, GROUP_ID, USER_ID, "Queued text", null, null, null, null, null, null, null,
                NOW.plusSeconds(15), NOW, 1);

        ChatAccessResponse access = new ChatAccessResponse(
                GROUP_ID, false, "MEMBER", false, null, "EVERYONE",
                true, true, true, true, false, 15, true, NOW.plusSeconds(15), 15L, false, List.of(item));

        when(slowModeQueueService.getAccess(any(), eq(GROUP_ID))).thenReturn(access);
        when(slowModeQueueService.listQueued(USER_ID, GROUP_ID)).thenReturn(List.of(item));
        when(slowModeQueueService.enqueue(any(), eq(GROUP_ID), any())).thenReturn(item);
        when(slowModeQueueService.cancel(USER_ID, GROUP_ID, QUEUE_ID)).thenReturn(List.of());

        mockMvc.perform(get("/api/v1/groups/{groupId}/access", GROUP_ID).with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.slowModeSeconds").value(15))
                .andExpect(jsonPath("$.queuedMessages[0].body").value("Queued text"));

        mockMvc.perform(post("/api/chat/groups/{groupId}/queued-messages", GROUP_ID)
                        .with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\":\"Queued text\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.position").value(1));

        mockMvc.perform(get("/api/v1/groups/{groupId}/queued-messages", GROUP_ID).with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].queueId").value(QUEUE_ID.toString()));

        mockMvc.perform(delete("/api/chat/groups/{groupId}/queued-messages/{queueId}", GROUP_ID, QUEUE_ID)
                        .with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$").isEmpty());
    }
}
