package com.circleup.group.group;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.group.permissions.GroupAccessMode;
import com.circleup.group.permissions.GroupPermissionsDto;
import com.circleup.group.permissions.GroupPermissionsService;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;

class GroupServiceTest {

    private static final Instant FIXED_INSTANT = Instant.parse("2026-12-21T09:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_INSTANT, ZoneOffset.UTC);

    private GroupRepository groupRepository;
    private GroupMemberRepository groupMemberRepository;
    private GroupService groupService;

    @BeforeEach
    void setUp() {
        groupRepository = mock(GroupRepository.class);
        groupMemberRepository = mock(GroupMemberRepository.class);
        groupService = new GroupService(groupRepository, groupMemberRepository, FIXED_CLOCK);
    }

    @Test
    void createGroupPersistsGroupAndAddsCreatorAsOwnerMember() {
        UUID ownerId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        CreateGroupRequest request = new CreateGroupRequest(
                "  Weekend Hikers  ",
                "Trail planning",
                Map.of("region", "EU")
        );

        when(groupRepository.save(any(GroupEntity.class))).thenAnswer(inv -> {
            GroupEntity entity = inv.getArgument(0, GroupEntity.class);
            entity.setId(groupId);
            return entity;
        });

        GroupResponse response = groupService.createGroup(request, ownerId);

        assertThat(response.id()).isEqualTo(groupId);
        assertThat(response.name()).isEqualTo("Weekend Hikers");
        assertThat(response.ownerId()).isEqualTo(ownerId);
        assertThat(response.description()).isEqualTo("Trail planning");
        assertThat(response.metadata()).containsEntry("region", "EU");
        assertThat(response.memberCount()).isEqualTo(1L);

        ArgumentCaptor<GroupMemberEntity> memberCaptor = ArgumentCaptor.forClass(GroupMemberEntity.class);
        verify(groupMemberRepository).save(memberCaptor.capture());
        GroupMemberEntity member = memberCaptor.getValue();
        assertThat(member.getGroupId()).isEqualTo(groupId);
        assertThat(member.getUserId()).isEqualTo(ownerId);
        assertThat(member.getRole()).isEqualTo(GroupRole.OWNER);
    }

    @Test
    void listGroupsReturnsPaginatedGroupsWithMemberCounts() {
        UUID userId = UUID.randomUUID();
        UUID group1Id = UUID.randomUUID();
        UUID group2Id = UUID.randomUUID();

        GroupEntity group1 = new GroupEntity("Alpha", userId, null, Map.of());
        group1.setId(group1Id);
        GroupEntity group2 = new GroupEntity("Beta", UUID.randomUUID(), "Desc", Map.of());
        group2.setId(group2Id);

        PageRequest pageable = PageRequest.of(0, 20);
        when(groupRepository.findAllByMemberUserId(userId, pageable))
                .thenReturn(new PageImpl<>(List.of(group1, group2), pageable, 2));
        when(groupMemberRepository.countMembersByGroupIds(List.of(group1Id, group2Id)))
                .thenReturn(List.of(
                        countProjection(group1Id, 3L),
                        countProjection(group2Id, 7L)
                ));

        Page<GroupResponse> page = groupService.listGroups(userId, pageable);

        assertThat(page.getTotalElements()).isEqualTo(2);
        assertThat(page.getContent()).extracting(GroupResponse::id).containsExactly(group1Id, group2Id);
        assertThat(page.getContent()).extracting(GroupResponse::memberCount).containsExactly(3L, 7L);
    }

    @Test
    void getGroupReturnsDetailsOrThrowsNotFound() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        GroupEntity group = new GroupEntity("Book Club", ownerId, "Monthly reads", Map.of());
        group.setId(groupId);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(5L);

        GroupResponse response = groupService.getGroup(groupId);
        assertThat(response.id()).isEqualTo(groupId);
        assertThat(response.memberCount()).isEqualTo(5L);

        UUID missingId = UUID.randomUUID();
        when(groupRepository.findById(missingId)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> groupService.getGroup(missingId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.NOT_FOUND);
    }

    @Test
    void updateGroupUpdatesFieldsForOwnerAndRejectsNonOwner() {
        UUID ownerId = UUID.randomUUID();
        UUID nonOwnerId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        GroupEntity group = new GroupEntity("Old Name", ownerId, "Old desc", Map.of("k", "v"));
        group.setId(groupId);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupRepository.save(any(GroupEntity.class))).thenAnswer(inv -> inv.getArgument(0, GroupEntity.class));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(4L);

        UpdateGroupRequest update = new UpdateGroupRequest("New Name", "New desc", Map.of("k", "v2"));
        GroupResponse updated = groupService.updateGroup(groupId, update, ownerId);

        assertThat(updated.name()).isEqualTo("New Name");
        assertThat(updated.description()).isEqualTo("New desc");
        assertThat(updated.metadata()).containsEntry("k", "v2");
        assertThat(updated.memberCount()).isEqualTo(4L);

        assertThatThrownBy(() -> groupService.updateGroup(groupId, update, nonOwnerId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);
    }

    @Test
    void updateGroupAvatarAllowsOwnerUnderDefaultRulesAndRespectsEditInfoModeEveryone() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID adminId = UUID.randomUUID();
        UUID memberId = UUID.randomUUID();
        UUID outsiderId = UUID.randomUUID();
        String avatarPath = "/api/v1/avatars/groups/" + groupId + "/" + UUID.randomUUID();
        String fullAvatarUrl = "https://localhost:9443" + avatarPath;

        GroupEntity group = new GroupEntity("Goa Trip", ownerId, null, Map.of());
        group.setId(groupId);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupRepository.save(any(GroupEntity.class))).thenAnswer(inv -> inv.getArgument(0, GroupEntity.class));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(3L);
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, adminId))
                .thenReturn(Optional.of(new GroupMemberEntity(groupId, adminId, GroupRole.ADMIN)));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, memberId))
                .thenReturn(Optional.of(new GroupMemberEntity(groupId, memberId, GroupRole.MEMBER)));
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, memberId)).thenReturn(true);
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, outsiderId)).thenReturn(false);

        GroupResponse savedByOwner = groupService.updateGroupAvatar(
                groupId,
                new UpdateGroupAvatarRequest(fullAvatarUrl),
                ownerId
        );
        assertThat(savedByOwner.avatarUrl()).isEqualTo(fullAvatarUrl);

        assertThatThrownBy(() -> groupService.updateGroupAvatar(
                groupId,
                new UpdateGroupAvatarRequest(null),
                adminId
        ))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);

        assertThatThrownBy(() -> groupService.updateGroupAvatar(
                groupId,
                new UpdateGroupAvatarRequest(fullAvatarUrl),
                memberId
        ))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);

        assertThatThrownBy(() -> groupService.updateGroupAvatar(
                groupId,
                new UpdateGroupAvatarRequest(null),
                memberId
        ))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);

        assertThatThrownBy(() -> groupService.updateGroupAvatar(
                groupId,
                new UpdateGroupAvatarRequest(fullAvatarUrl),
                outsiderId
        ))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);

        assertThatThrownBy(() -> groupService.updateGroupAvatar(
                groupId,
                new UpdateGroupAvatarRequest("https://evil.example/avatar.jpg"),
                ownerId
        )).isInstanceOf(IllegalArgumentException.class);

        String otherGroupAvatar = "/api/v1/avatars/groups/" + UUID.randomUUID() + "/" + UUID.randomUUID();
        assertThatThrownBy(() -> groupService.updateGroupAvatar(
                groupId,
                new UpdateGroupAvatarRequest(otherGroupAvatar),
                ownerId
        )).isInstanceOf(IllegalArgumentException.class);

        // When editInfoMode = EVERYONE (#2), group members can edit info and group photo, while outsiders stay 403.
        GroupPermissionsService permissionsService = mock(GroupPermissionsService.class);
        when(permissionsService.getPermissionsInternal(groupId)).thenReturn(new GroupPermissionsDto(
                groupId,
                GroupAccessMode.OWNER_ONLY,
                GroupAccessMode.EVERYONE,
                GroupAccessMode.OWNER_ONLY,
                false,
                true,
                true,
                true,
                true,
                false,
                0
        ));
        groupService.setGroupPermissionsService(permissionsService);

        GroupResponse editedByMember = groupService.updateGroup(
                groupId,
                new UpdateGroupRequest("Goa 2027", null, null),
                memberId
        );
        assertThat(editedByMember.name()).isEqualTo("Goa 2027");

        GroupResponse savedByMember = groupService.updateGroupAvatar(
                groupId,
                new UpdateGroupAvatarRequest(avatarPath),
                memberId
        );
        assertThat(savedByMember.avatarUrl()).isEqualTo(avatarPath);

        GroupResponse clearedByMember = groupService.updateGroupAvatar(
                groupId,
                new UpdateGroupAvatarRequest(null),
                memberId
        );
        assertThat(clearedByMember.avatarUrl()).isNull();

        assertThatThrownBy(() -> groupService.updateGroup(
                groupId,
                new UpdateGroupRequest("Nope", null, null),
                outsiderId
        ))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);
    }

    @Test
    void deleteGroupDeletesForOwnerAndRejectsNonOwner() {
        UUID ownerId = UUID.randomUUID();
        UUID nonOwnerId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        GroupEntity group = new GroupEntity("Temp", ownerId, null, Map.of());
        group.setId(groupId);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));

        assertThatThrownBy(() -> groupService.deleteGroup(groupId, nonOwnerId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);
        verify(groupRepository, never()).delete(any());

        groupService.deleteGroup(groupId, ownerId);
        verify(groupRepository).delete(group);
    }

    @Test
    void listMembersReturnsMembersForMemberAndRejectsNonMemberOrMissingGroup() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID memberId = UUID.randomUUID();
        UUID outsiderId = UUID.randomUUID();
        GroupEntity group = new GroupEntity("Hikers", ownerId, null, Map.of());
        group.setId(groupId);

        GroupMemberEntity ownerMember = new GroupMemberEntity(groupId, ownerId, GroupRole.OWNER);
        ownerMember.setJoinedAt(FIXED_INSTANT);
        GroupMemberEntity regularMember = new GroupMemberEntity(groupId, memberId, GroupRole.MEMBER);
        regularMember.setJoinedAt(FIXED_INSTANT.plusSeconds(60));

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, memberId)).thenReturn(true);
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, outsiderId)).thenReturn(false);
        when(groupMemberRepository.findByGroupId(groupId)).thenReturn(List.of(ownerMember, regularMember));

        List<GroupMemberResponse> members = groupService.listMembers(groupId, memberId);
        assertThat(members).containsExactly(
                new GroupMemberResponse(groupId, ownerId, GroupMemberResponse.UNKNOWN_DISPLAY_NAME, GroupRole.OWNER, FIXED_INSTANT),
                new GroupMemberResponse(groupId, memberId, GroupMemberResponse.UNKNOWN_DISPLAY_NAME, GroupRole.MEMBER, FIXED_INSTANT.plusSeconds(60))
        );

        UserProfileLookup profileLookup = mock(UserProfileLookup.class);
        when(profileLookup.findDisplayNames(List.of(ownerId, memberId)))
                .thenReturn(Map.of(ownerId, "Owner Alice", memberId, "Member Bob"));
        GroupService serviceWithProfiles = new GroupService(
                groupRepository,
                groupMemberRepository,
                null,
                com.circleup.group.cleanup.GroupCleanupClient.NOOP,
                profileLookup,
                FIXED_CLOCK
        );
        assertThat(serviceWithProfiles.listMembers(groupId, memberId)).containsExactly(
                new GroupMemberResponse(groupId, ownerId, "Owner Alice", GroupRole.OWNER, FIXED_INSTANT),
                new GroupMemberResponse(groupId, memberId, "Member Bob", GroupRole.MEMBER, FIXED_INSTANT.plusSeconds(60))
        );

        // Graceful fallback if lookup throws or omits a member
        when(profileLookup.findDisplayNames(any())).thenThrow(new RuntimeException("auth-service unavailable"));
        assertThat(serviceWithProfiles.listMembers(groupId, memberId)).containsExactly(
                new GroupMemberResponse(groupId, ownerId, GroupMemberResponse.UNKNOWN_DISPLAY_NAME, GroupRole.OWNER, FIXED_INSTANT),
                new GroupMemberResponse(groupId, memberId, GroupMemberResponse.UNKNOWN_DISPLAY_NAME, GroupRole.MEMBER, FIXED_INSTANT.plusSeconds(60))
        );

        assertThatThrownBy(() -> groupService.listMembers(groupId, outsiderId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);

        UUID missingGroupId = UUID.randomUUID();
        when(groupRepository.findById(missingGroupId)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> groupService.listMembers(missingGroupId, memberId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.NOT_FOUND);
    }

    private static GroupMemberRepository.GroupMemberCount countProjection(UUID groupId, long count) {
        return new GroupMemberRepository.GroupMemberCount() {
            @Override
            public UUID getGroupId() {
                return groupId;
            }

            @Override
            public long getMemberCount() {
                return count;
            }
        };
    }
}
