package com.circleup.group.group;

import static org.hamcrest.Matchers.hasItem;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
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
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.method.annotation.AuthenticationPrincipalArgumentResolver;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class GroupControllerTest {

    private static final Instant FIXED_INSTANT = Instant.parse("2026-12-21T09:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_INSTANT, ZoneOffset.UTC);

    private GroupService groupService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        groupService = mock(GroupService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(new GroupController(groupService))
                .setControllerAdvice(new GlobalExceptionHandler(FIXED_CLOCK))
                .setCustomArgumentResolvers(new AuthenticationPrincipalArgumentResolver())
                .build();
    }

    @AfterEach
    void clearContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void createGroupReturnsCreatedWhenAuthenticated() throws Exception {
        UUID userId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        authenticate(userId);

        GroupResponse created = new GroupResponse(
                groupId, "Runners", userId, "Morning 5k", Map.of(), 1L, FIXED_INSTANT, FIXED_INSTANT
        );
        when(groupService.createGroup(any(CreateGroupRequest.class), eq(userId))).thenReturn(created);

        mockMvc.perform(post("/api/groups")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name": "Runners",
                                  "description": "Morning 5k"
                                }
                                """))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(groupId.toString()))
                .andExpect(jsonPath("$.name").value("Runners"))
                .andExpect(jsonPath("$.ownerId").value(userId.toString()))
                .andExpect(jsonPath("$.memberCount").value(1));
    }

    @Test
    void createGroupReturnsValidationErrorWhenNameBlank() throws Exception {
        authenticate(UUID.randomUUID());

        mockMvc.perform(post("/api/groups")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name": "   "
                                }
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.message").value("Validation failed"))
                .andExpect(jsonPath("$.fieldErrors[*].field", hasItem("name")));
    }

    @Test
    void listGroupsReturnsPageForAuthenticatedUser() throws Exception {
        UUID userId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        authenticate(userId);

        GroupResponse item = new GroupResponse(
                groupId, "Runners", userId, null, Map.of(), 2L, FIXED_INSTANT, FIXED_INSTANT
        );
        when(groupService.listGroups(eq(userId), any(Pageable.class)))
                .thenReturn(new PageImpl<>(List.of(item), PageRequest.of(0, 10), 1));

        mockMvc.perform(get("/api/groups").param("page", "0").param("size", "10"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content[0].id").value(groupId.toString()))
                .andExpect(jsonPath("$.content[0].memberCount").value(2))
                .andExpect(jsonPath("$.page").value(0))
                .andExpect(jsonPath("$.size").value(10))
                .andExpect(jsonPath("$.totalElements").value(1))
                .andExpect(jsonPath("$.last").value(true));
    }

    @Test
    void getGroupReturnsDetailsAndMapsMissingTo404ApiError() throws Exception {
        UUID groupId = UUID.randomUUID();
        GroupResponse group = new GroupResponse(
                groupId, "Runners", UUID.randomUUID(), null, Map.of(), 4L, FIXED_INSTANT, FIXED_INSTANT
        );
        when(groupService.getGroup(groupId)).thenReturn(group);

        mockMvc.perform(get("/api/groups/{groupId}", groupId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(groupId.toString()))
                .andExpect(jsonPath("$.memberCount").value(4));

        UUID missingId = UUID.randomUUID();
        when(groupService.getGroup(missingId))
                .thenThrow(Status.NOT_FOUND.withDescription("Group not found: " + missingId).asRuntimeException());

        mockMvc.perform(get("/api/groups/{groupId}", missingId))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status").value(404))
                .andExpect(jsonPath("$.error").value("Not Found"))
                .andExpect(jsonPath("$.path").value("/api/groups/" + missingId));
    }

    @Test
    void updateGroupSupportsPutAndPatchAndMapsForbiddenTo403() throws Exception {
        UUID userId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        authenticate(userId);

        GroupResponse updated = new GroupResponse(
                groupId, "Renamed", userId, "Updated", Map.of(), 3L, FIXED_INSTANT, FIXED_INSTANT
        );
        when(groupService.updateGroup(eq(groupId), any(UpdateGroupRequest.class), eq(userId))).thenReturn(updated);

        mockMvc.perform(put("/api/groups/{groupId}", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"name":"Renamed","description":"Updated"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("Renamed"));

        mockMvc.perform(patch("/api/groups/{groupId}", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"name":"Renamed"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("Renamed"));

        when(groupService.updateGroup(eq(groupId), any(UpdateGroupRequest.class), eq(userId)))
                .thenThrow(Status.PERMISSION_DENIED.withDescription("Only the group owner can update this group")
                        .asRuntimeException());

        mockMvc.perform(patch("/api/groups/{groupId}", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"name":"Renamed"}
                                """))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));
    }

    @Test
    void updateAndDeleteGroupAvatarEnforceRoleAndValidation() throws Exception {
        UUID actorId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        String avatarUrl = "https://localhost:9443/api/v1/avatars/groups/" + groupId + "/" + UUID.randomUUID();
        authenticate(actorId);

        GroupResponse updated = new GroupResponse(
                groupId, "Runners", UUID.randomUUID(), null, Map.of(), 3L, FIXED_INSTANT, FIXED_INSTANT, avatarUrl
        );
        when(groupService.updateGroupAvatar(eq(groupId), eq(new UpdateGroupAvatarRequest(avatarUrl)), eq(actorId)))
                .thenReturn(updated);

        mockMvc.perform(put("/api/groups/{groupId}/avatar", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"avatarUrl\":\"" + avatarUrl + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.avatarUrl").value(avatarUrl));

        GroupResponse cleared = new GroupResponse(
                groupId, "Runners", UUID.randomUUID(), null, Map.of(), 3L, FIXED_INSTANT, FIXED_INSTANT, null
        );
        when(groupService.updateGroupAvatar(eq(groupId), eq(new UpdateGroupAvatarRequest(null)), eq(actorId)))
                .thenReturn(cleared);

        mockMvc.perform(delete("/api/groups/{groupId}/avatar", groupId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.avatarUrl").doesNotExist());

        when(groupService.updateGroupAvatar(eq(groupId), any(UpdateGroupAvatarRequest.class), eq(actorId)))
                .thenThrow(Status.PERMISSION_DENIED
                        .withDescription("Only a group owner or admin can change the group profile photo")
                        .asRuntimeException());

        mockMvc.perform(put("/api/groups/{groupId}/avatar", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"avatarUrl\":\"" + avatarUrl + "\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));
    }

    @Test
    void deleteGroupReturnsNoContentAndMapsForbiddenTo403() throws Exception {
        UUID userId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        authenticate(userId);

        mockMvc.perform(delete("/api/groups/{groupId}", groupId))
                .andExpect(status().isNoContent());
        verify(groupService).deleteGroup(groupId, userId);

        doThrow(Status.PERMISSION_DENIED.withDescription("Only the group owner can delete this group")
                .asRuntimeException()).when(groupService).deleteGroup(groupId, userId);

        mockMvc.perform(delete("/api/groups/{groupId}", groupId))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));
    }

    @Test
    void listMembersReturnsMembersForMemberAndMapsForbiddenAndNotFound() throws Exception {
        UUID userId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        authenticate(userId);

        when(groupService.listMembers(groupId, userId)).thenReturn(List.of(
                new GroupMemberResponse(groupId, ownerId, "Owner Alice", GroupRole.OWNER, FIXED_INSTANT),
                new GroupMemberResponse(groupId, userId, "Member Bob", GroupRole.MEMBER, FIXED_INSTANT.plusSeconds(30))
        ));

        mockMvc.perform(get("/api/groups/{groupId}/members", groupId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].groupId").value(groupId.toString()))
                .andExpect(jsonPath("$[0].userId").value(ownerId.toString()))
                .andExpect(jsonPath("$[0].displayName").value("Owner Alice"))
                .andExpect(jsonPath("$[0].role").value("OWNER"))
                .andExpect(jsonPath("$[0].joinedAt").value(FIXED_INSTANT.toString()))
                .andExpect(jsonPath("$[1].userId").value(userId.toString()))
                .andExpect(jsonPath("$[1].displayName").value("Member Bob"))
                .andExpect(jsonPath("$[1].role").value("MEMBER"));

        when(groupService.listMembers(groupId, userId))
                .thenThrow(Status.PERMISSION_DENIED.withDescription("Only group members can view the member list")
                        .asRuntimeException());

        mockMvc.perform(get("/api/groups/{groupId}/members", groupId))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403))
                .andExpect(jsonPath("$.error").value("Forbidden"))
                .andExpect(jsonPath("$.path").value("/api/groups/" + groupId + "/members"));

        UUID missingGroupId = UUID.randomUUID();
        when(groupService.listMembers(missingGroupId, userId))
                .thenThrow(Status.NOT_FOUND.withDescription("Group not found: " + missingGroupId)
                        .asRuntimeException());

        mockMvc.perform(get("/api/groups/{groupId}/members", missingGroupId))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status").value(404))
                .andExpect(jsonPath("$.error").value("Not Found"))
                .andExpect(jsonPath("$.path").value("/api/groups/" + missingGroupId + "/members"));
    }

    private static void authenticate(UUID userId) {
        CurrentUser user = new CurrentUser(userId, "USER", "EU", null);
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
                user, null, List.of(new SimpleGrantedAuthority("ROLE_USER"))
        ));
    }
}
