package com.circleup.group.group;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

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
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;

class GroupServiceEdgeCasesTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-21T10:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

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
    void createGroupRejectsBlankNameAndTrimsValidName() {
        UUID ownerId = UUID.randomUUID();
        assertThatThrownBy(() -> groupService.createGroup(new CreateGroupRequest("   ", "desc", null), ownerId))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("name must not be blank");
        verify(groupRepository, never()).save(any());

        when(groupRepository.save(any(GroupEntity.class))).thenAnswer(inv -> {
            GroupEntity saved = inv.getArgument(0);
            saved.setId(UUID.randomUUID());
            return saved;
        });

        GroupResponse response = groupService.createGroup(
                new CreateGroupRequest("  Hiking Club  ", null, null),
                ownerId
        );
        assertThat(response.name()).isEqualTo("Hiking Club");
        assertThat(response.metadata()).isEmpty();
        assertThat(response.createdAt()).isEqualTo(FIXED_NOW);
    }

    @Test
    void listGroupsSkipsMemberCountQueryWhenPageIsEmpty() {
        UUID actorId = UUID.randomUUID();
        PageRequest pageable = PageRequest.of(0, 10);
        when(groupRepository.findAllByMemberUserId(actorId, pageable)).thenReturn(Page.empty(pageable));

        Page<GroupResponse> result = groupService.listGroups(actorId, pageable);

        assertThat(result).isEmpty();
        verify(groupMemberRepository, never()).countMembersByGroupIds(any());
    }

    @Test
    void listGroupsWithSearchEscapesLikeWildcardsAndTrimsQuery() {
        UUID actorId = UUID.randomUUID();
        PageRequest pageable = PageRequest.of(0, 20);
        GroupEntity matching = new GroupEntity("50%_\\Club", actorId, null, Map.of());
        UUID groupId = UUID.randomUUID();
        matching.setId(groupId);
        matching.setCreatedAt(FIXED_NOW);
        matching.setUpdatedAt(FIXED_NOW);

        when(groupRepository.findAllByMemberUserIdAndNameLike(
                eq(actorId),
                eq("%50\\%\\_\\\\club%"),
                eq(pageable)
        )).thenReturn(new PageImpl<>(List.of(matching), pageable, 1));
        when(groupMemberRepository.countMembersByGroupIds(List.of(groupId))).thenReturn(List.of());

        Page<GroupResponse> result = groupService.listGroups(actorId, "  50%_\\Club  ", pageable);

        assertThat(result.getContent()).hasSize(1);
        assertThat(result.getContent().get(0).name()).isEqualTo("50%_\\Club");
        assertThat(result.getContent().get(0).memberCount()).isZero();
    }

    @Test
    void listGroupsRejectsOverlongSearchTerm() {
        UUID actorId = UUID.randomUUID();
        String overlong = "a".repeat(121);

        assertThatThrownBy(() -> groupService.listGroups(actorId, overlong, PageRequest.of(0, 10)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("120");
    }

    @Test
    void updateGroupThrowsNotFoundWhenGroupIsMissing() {
        UUID missingId = UUID.randomUUID();
        UUID actorId = UUID.randomUUID();
        when(groupRepository.findById(missingId)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> groupService.updateGroup(
                missingId,
                new UpdateGroupRequest("New Name", null, null),
                actorId
        ))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.NOT_FOUND);
    }

    @Test
    void updateGroupRejectsEmptyPayloadAndBlankName() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();

        assertThatThrownBy(() -> groupService.updateGroup(
                groupId,
                new UpdateGroupRequest(null, null, null),
                ownerId
        ))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("At least one editable field");

        GroupEntity existing = new GroupEntity("Original", ownerId, "Old desc", Map.of("region", "EU"));
        existing.setId(groupId);
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(existing));

        assertThatThrownBy(() -> groupService.updateGroup(
                groupId,
                new UpdateGroupRequest("   ", null, null),
                ownerId
        ))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("name must not be blank");
    }

    @Test
    void updateGroupPreservesUntouchedFieldsDuringPartialUpdate() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        GroupEntity existing = new GroupEntity("Original", ownerId, "Original desc", Map.of("region", "EU"));
        existing.setId(groupId);
        existing.setCreatedAt(FIXED_NOW.minusSeconds(60));
        existing.setUpdatedAt(FIXED_NOW.minusSeconds(60));

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(existing));
        when(groupRepository.save(any(GroupEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(3L);

        GroupResponse updated = groupService.updateGroup(
                groupId,
                new UpdateGroupRequest(null, "Updated desc", null),
                ownerId
        );

        assertThat(updated.name()).isEqualTo("Original");
        assertThat(updated.description()).isEqualTo("Updated desc");
        assertThat(updated.metadata()).containsEntry("region", "EU");
        assertThat(updated.memberCount()).isEqualTo(3L);
        assertThat(updated.updatedAt()).isEqualTo(FIXED_NOW);
    }

    @Test
    void deleteGroupThrowsNotFoundWhenMissingAndPermissionDeniedForNonOwner() {
        UUID missingId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID nonOwnerId = UUID.randomUUID();
        when(groupRepository.findById(missingId)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> groupService.deleteGroup(missingId, ownerId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.NOT_FOUND);

        UUID existingId = UUID.randomUUID();
        GroupEntity existing = new GroupEntity("Owned Group", ownerId, null, Map.of());
        existing.setId(existingId);
        when(groupRepository.findById(existingId)).thenReturn(Optional.of(existing));

        assertThatThrownBy(() -> groupService.deleteGroup(existingId, nonOwnerId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);
        verify(groupRepository, never()).delete(any());
    }
}
