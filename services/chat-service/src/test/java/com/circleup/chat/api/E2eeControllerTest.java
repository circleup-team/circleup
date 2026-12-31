package com.circleup.chat.api;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.chat.config.ChatSecurityConfig;
import com.circleup.chat.e2ee.E2eeController;
import com.circleup.chat.e2ee.E2eeDtos.DeviceDto;
import com.circleup.chat.e2ee.E2eeDtos.GroupE2eeEventDto;
import com.circleup.chat.e2ee.E2eeDtos.KeyBackupDto;
import com.circleup.chat.e2ee.E2eeDtos.PublishCommitResponse;
import com.circleup.chat.e2ee.E2eeService;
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

@WebMvcTest(E2eeController.class)
@Import({ChatSecurityConfig.class, SecurityErrorHandlers.class})
class E2eeControllerTest {

    private static final UUID USER_ID = UUID.randomUUID();
    private static final UUID DEVICE_ID = UUID.randomUUID();
    private static final UUID GROUP_ID = UUID.randomUUID();
    private static final Instant NOW = Instant.parse("2026-12-31T08:00:00Z");
    private static final CurrentUser CURRENT = new CurrentUser(USER_ID, "USER", "IN-KL", "org-1");
    private static final Authentication AUTH = new UsernamePasswordAuthenticationToken(
            CURRENT, null, List.of(new SimpleGrantedAuthority("ROLE_USER")));

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private E2eeService e2eeService;

    @Test
    void registersDeviceAndStoresBackup() throws Exception {
        when(e2eeService.registerDevice(eq(USER_ID), any()))
                .thenReturn(new DeviceDto(DEVICE_ID, USER_ID, "Chrome", "pub-b64", NOW, NOW));
        when(e2eeService.saveBackup(eq(USER_ID), any()))
                .thenReturn(new KeyBackupDto(USER_ID, "PBKDF2-SHA256", 600000, "salt", "iv", "ct", 1, NOW));

        mockMvc.perform(post("/api/v1/e2ee/devices")
                        .with(authentication(AUTH))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"label\":\"Chrome\",\"signaturePublicKey\":\"pub-b64\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.deviceId").value(DEVICE_ID.toString()))
                .andExpect(jsonPath("$.signaturePublicKey").value("pub-b64"));

        mockMvc.perform(put("/api/v1/e2ee/backup")
                        .with(authentication(AUTH))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"kdf\":\"PBKDF2-SHA256\",\"iterations\":600000,\"saltB64\":\"salt\",\"ivB64\":\"iv\",\"ciphertextB64\":\"ct\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(1));
    }

    @Test
    void publishCommitReturns409OnEpochConflict() throws Exception {
        when(e2eeService.publishCommit(eq(USER_ID), eq(GROUP_ID), any()))
                .thenThrow(new ChatException(Reason.CONFLICT, "MLS group epoch changed; refresh and retry"));

        mockMvc.perform(post("/api/v1/groups/{groupId}/e2ee/commits", GROUP_ID)
                        .with(authentication(AUTH))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"senderDeviceId\":\"" + DEVICE_ID + "\",\"expectedCurrentEpoch\":1,\"epoch\":2,\"commitPayloadB64\":\"abc\"}"))
                .andExpect(status().isConflict());
    }

    @Test
    void publishCommitReturns201WithSeqAndRequiresAuth() throws Exception {
        GroupE2eeEventDto commit = new GroupE2eeEventDto(
                UUID.randomUUID(), GROUP_ID, 7L, "COMMIT", 1L, USER_ID, DEVICE_ID, null, "abc", NOW);
        when(e2eeService.publishCommit(eq(USER_ID), eq(GROUP_ID), any()))
                .thenReturn(new PublishCommitResponse(commit, List.of()));

        mockMvc.perform(post("/api/v1/groups/{groupId}/e2ee/commits", GROUP_ID)
                        .with(authentication(AUTH))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"senderDeviceId\":\"" + DEVICE_ID + "\",\"epoch\":1,\"commitPayloadB64\":\"abc\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.commit.seq").value(7));

        mockMvc.perform(get("/api/v1/e2ee/devices/me")).andExpect(status().isUnauthorized());
    }
}
