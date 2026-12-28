package com.circleup.group.moderation;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.common.error.GlobalExceptionHandler;
import com.circleup.common.security.CurrentUser;
import com.circleup.group.group.GroupMemberResponse;
import com.circleup.group.group.GroupRole;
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

class GroupModerationControllerTest {

    private static final Instant FIXED_INSTANT = Instant.parse("2026-12-28T12:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_INSTANT, ZoneOffset.UTC);

    private GroupModerationService moderationService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        moderationService = mock(GroupModerationService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(new GroupModerationController(moderationService))
                .setControllerAdvice(new GlobalExceptionHandler(FIXED_CLOCK))
                .setCustomArgumentResolvers(new AuthenticationPrincipalArgumentResolver())
                .build();
    }

    @AfterEach
    void clearContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void moderationEndpointsHandleBansJoinRequestsAndMutes() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID targetId = UUID.randomUUID();
        UUID requestId = UUID.randomUUID();
        authenticate(ownerId);

        GroupBanDto ban = new GroupBanDto(groupId, targetId, ownerId, "Spam", FIXED_INSTANT, "Alex", null);
        when(moderationService.listBans(groupId, ownerId)).thenReturn(List.of(ban));
        when(moderationService.banMember(groupId, targetId, "Spam", ownerId)).thenReturn(ban);

        GroupJoinRequestDto pending = new GroupJoinRequestDto(
                requestId, groupId, targetId, null, GroupJoinRequestStatus.PENDING, FIXED_INSTANT, "Sam", null);
        GroupJoinRequestDto approved = new GroupJoinRequestDto(
                requestId, groupId, targetId, null, GroupJoinRequestStatus.APPROVED, FIXED_INSTANT, "Sam", null);
        when(moderationService.listJoinRequests(groupId, ownerId)).thenReturn(List.of(pending));
        when(moderationService.approveJoinRequest(groupId, requestId, ownerId)).thenReturn(approved);

        GroupMemberResponse muted = new GroupMemberResponse(
                groupId, targetId, "Sam", GroupRole.MEMBER, FIXED_INSTANT, null, true, FIXED_INSTANT.plusSeconds(3600));
        when(moderationService.muteMember(eq(groupId), eq(targetId), any(MuteMemberRequest.class), eq(ownerId)))
                .thenReturn(muted);

        mockMvc.perform(get("/api/groups/{groupId}/bans", groupId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].userId").value(targetId.toString()))
                .andExpect(jsonPath("$[0].reason").value("Spam"));

        mockMvc.perform(post("/api/groups/{groupId}/bans/{userId}", groupId, targetId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"Spam\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.bannedBy").value(ownerId.toString()));

        mockMvc.perform(delete("/api/groups/{groupId}/bans/{userId}", groupId, targetId))
                .andExpect(status().isNoContent());
        verify(moderationService).unbanMember(groupId, targetId, ownerId);

        mockMvc.perform(get("/api/groups/{groupId}/join-requests", groupId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].status").value("PENDING"));

        mockMvc.perform(post("/api/groups/{groupId}/join-requests/{requestId}/approve", groupId, requestId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("APPROVED"));

        mockMvc.perform(post("/api/groups/{groupId}/members/{userId}/mute", groupId, targetId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"durationSeconds\":3600,\"permanent\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.chatMuted").value(true));

        mockMvc.perform(delete("/api/groups/{groupId}/members/{userId}/mute", groupId, targetId))
                .andExpect(status().isNoContent());
        verify(moderationService).unmuteMember(groupId, targetId, ownerId);

        UUID nonOwnerId = UUID.randomUUID();
        authenticate(nonOwnerId);
        when(moderationService.listBans(groupId, nonOwnerId))
                .thenThrow(Status.PERMISSION_DENIED.withDescription("Only the group owner can view banned members").asRuntimeException());

        mockMvc.perform(get("/api/groups/{groupId}/bans", groupId))
                .andExpect(status().isForbidden());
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
