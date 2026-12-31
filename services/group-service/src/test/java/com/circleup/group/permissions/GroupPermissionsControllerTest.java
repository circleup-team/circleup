package com.circleup.group.permissions;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.common.error.GlobalExceptionHandler;
import com.circleup.common.security.CurrentUser;
import io.grpc.Status;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.method.annotation.AuthenticationPrincipalArgumentResolver;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class GroupPermissionsControllerTest {

    private static final Instant FIXED_INSTANT = Instant.parse("2026-12-28T10:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_INSTANT, ZoneOffset.UTC);

    private GroupPermissionsService permissionsService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        permissionsService = mock(GroupPermissionsService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(new GroupPermissionsController(permissionsService))
                .setControllerAdvice(new GlobalExceptionHandler(FIXED_CLOCK))
                .setCustomArgumentResolvers(new AuthenticationPrincipalArgumentResolver())
                .build();
    }

    @AfterEach
    void clearContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void getAndPatchPermissionsWorkAndEnforceOwnerAccess() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        authenticate(ownerId);

        GroupPermissionsDto dto = new GroupPermissionsDto(
                groupId,
                GroupAccessMode.EVERYONE,
                GroupAccessMode.OWNER_ONLY,
                GroupAccessMode.OWNER_ONLY,
                true,
                true,
                false,
                true,
                false,
                false,
                30
        );
        when(permissionsService.getPermissions(groupId, ownerId)).thenReturn(GroupPermissionsDto.defaultsFor(groupId));
        when(permissionsService.updatePermissions(eq(groupId), any(), eq(ownerId))).thenReturn(dto);

        mockMvc.perform(get("/api/groups/{groupId}/permissions", groupId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sendMessagesMode").value("OWNER_ONLY"))
                .andExpect(jsonPath("$.slowModeSeconds").value(0));

        mockMvc.perform(patch("/api/groups/{groupId}/permissions", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "sendMessagesMode": "EVERYONE",
                                  "approveNewMembers": true,
                                  "allowMemberFiles": false,
                                  "allowMemberPolls": false,
                                  "slowModeSeconds": 30
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sendMessagesMode").value("EVERYONE"))
                .andExpect(jsonPath("$.approveNewMembers").value(true))
                .andExpect(jsonPath("$.allowMemberFiles").value(false))
                .andExpect(jsonPath("$.allowMemberPolls").value(false))
                .andExpect(jsonPath("$.slowModeSeconds").value(30));

        UUID memberId = UUID.randomUUID();
        authenticate(memberId);
        when(permissionsService.updatePermissions(eq(groupId), any(), eq(memberId)))
                .thenThrow(Status.PERMISSION_DENIED
                        .withDescription("Only the group owner can change group permissions")
                        .asRuntimeException());

        mockMvc.perform(put("/api/groups/{groupId}/permissions", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "sendMessagesMode": "EVERYONE"
                                }
                                """))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.message").value("Only the group owner can change group permissions"));
    }

    private static void authenticate(UUID userId) {
        CurrentUser principal = new CurrentUser(userId, "USER", "EU", null);
        UsernamePasswordAuthenticationToken auth = new UsernamePasswordAuthenticationToken(
                principal,
                null,
                List.of(new SimpleGrantedAuthority("ROLE_USER"))
        );
        SecurityContextHolder.getContext().setAuthentication(auth);
    }
}
