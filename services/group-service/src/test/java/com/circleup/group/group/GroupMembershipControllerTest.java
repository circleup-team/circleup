package com.circleup.group.group;

import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.common.error.GlobalExceptionHandler;
import com.circleup.common.security.CurrentUser;
import io.grpc.Status;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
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

class GroupMembershipControllerTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-22T12:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    private GroupService groupService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        groupService = mock(GroupService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(new GroupController(groupService))
                .setControllerAdvice(
                        new GroupRequestExceptionHandler(FIXED_CLOCK),
                        new GlobalExceptionHandler(FIXED_CLOCK)
                )
                .setCustomArgumentResolvers(new AuthenticationPrincipalArgumentResolver())
                .build();
    }

    @AfterEach
    void clearSecurityContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void removeMemberReturnsNoContentAndMapsErrorResponses() throws Exception {
        UUID actorId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        UUID targetUserId = UUID.randomUUID();

        mockMvc.perform(delete("/api/groups/{groupId}/members/{userId}", groupId, targetUserId))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401));

        authenticate(actorId);

        mockMvc.perform(delete("/api/groups/{groupId}/members/not-a-uuid", groupId))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        doNothing().when(groupService).removeMember(groupId, targetUserId, actorId);
        mockMvc.perform(delete("/api/groups/{groupId}/members/{userId}", groupId, targetUserId))
                .andExpect(status().isNoContent());
        verify(groupService).removeMember(groupId, targetUserId, actorId);

        doThrow(Status.FAILED_PRECONDITION.withDescription("Cannot remove the group owner").asRuntimeException())
                .when(groupService).removeMember(groupId, actorId, actorId);
        mockMvc.perform(delete("/api/groups/{groupId}/members/{userId}", groupId, actorId))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.message").value("Cannot remove the group owner"));

        doThrow(Status.PERMISSION_DENIED.withDescription("Only a group owner or admin can remove members")
                        .asRuntimeException())
                .when(groupService).removeMember(groupId, targetUserId, actorId);
        mockMvc.perform(delete("/api/groups/{groupId}/members/{userId}", groupId, targetUserId))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));

        doThrow(Status.NOT_FOUND.withDescription("Target user is not a member").asRuntimeException())
                .when(groupService).removeMember(groupId, targetUserId, actorId);
        mockMvc.perform(delete("/api/groups/{groupId}/members/{userId}", groupId, targetUserId))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status").value(404));
    }

    @Test
    void transferOwnershipReturnsUpdatedGroupAndMapsValidationAndConflictErrors() throws Exception {
        UUID actorId = UUID.randomUUID();
        UUID newOwnerId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();

        authenticate(actorId);

        mockMvc.perform(post("/api/groups/{groupId}/transfer", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
        verifyNoInteractions(groupService);

        GroupResponse transferred = new GroupResponse(
                groupId, "Core Team", newOwnerId, "Ops", Map.of(), 4L, FIXED_NOW.minusSeconds(600), FIXED_NOW
        );
        when(groupService.transferOwnership(groupId, newOwnerId, actorId)).thenReturn(transferred);

        mockMvc.perform(post("/api/groups/{groupId}/transfer", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"newOwnerId\":\"" + newOwnerId + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ownerId").value(newOwnerId.toString()))
                .andExpect(jsonPath("$.memberCount").value(4));

        when(groupService.transferOwnership(groupId, actorId, actorId))
                .thenThrow(Status.ABORTED.withDescription("Target user is already the group owner").asRuntimeException());
        mockMvc.perform(post("/api/groups/{groupId}/transfer", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"newOwnerId\":\"" + actorId + "\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.status").value(409));
    }

    @Test
    void leaveGroupReturnsNoContentAndMapsOwnerLeaveBlockedToApiError() throws Exception {
        UUID actorId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();

        mockMvc.perform(post("/api/groups/{groupId}/leave", groupId))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401));

        authenticate(actorId);
        doNothing().when(groupService).leaveGroup(groupId, actorId);
        mockMvc.perform(post("/api/groups/{groupId}/leave", groupId))
                .andExpect(status().isNoContent());
        verify(groupService).leaveGroup(groupId, actorId);

        doThrow(Status.FAILED_PRECONDITION
                        .withDescription("Group owner cannot leave the group; transfer ownership first")
                        .asRuntimeException())
                .when(groupService).leaveGroup(groupId, actorId);
        mockMvc.perform(post("/api/groups/{groupId}/leave", groupId))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.message").value(
                        "Group owner cannot leave the group; transfer ownership first"
                ));
    }

    private static void authenticate(UUID userId) {
        CurrentUser principal = new CurrentUser(userId, "USER", "US", null);
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(
                        principal,
                        null,
                        List.of(new SimpleGrantedAuthority("ROLE_USER"))
                )
        );
    }
}
