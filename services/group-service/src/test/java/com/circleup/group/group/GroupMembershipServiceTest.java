package com.circleup.group.group;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.group.grpc.GroupMemberCache;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class GroupMembershipServiceTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-22T12:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    private GroupRepository groupRepository;
    private GroupMemberRepository groupMemberRepository;
    private GroupMemberCache groupMemberCache;
    private GroupService groupService;

    @BeforeEach
    void setUp() {
        groupRepository = mock(GroupRepository.class);
        groupMemberRepository = mock(GroupMemberRepository.class);
        groupMemberCache = mock(GroupMemberCache.class);
        groupService = new GroupService(groupRepository, groupMemberRepository, groupMemberCache, FIXED_CLOCK);
    }

    @Test
    void removeMemberByOwnerAndAdminDeletesRowAndUpdatesRedisCache() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID adminId = UUID.randomUUID();
        UUID memberAId = UUID.randomUUID();
        UUID memberBId = UUID.randomUUID();

        GroupEntity group = group(groupId, ownerId, "Hiking Club");
        GroupMemberEntity memberA = new GroupMemberEntity(groupId, memberAId, GroupRole.MEMBER);
        GroupMemberEntity memberB = new GroupMemberEntity(groupId, memberBId, GroupRole.MEMBER);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, adminId))
                .thenReturn(Optional.of(new GroupMemberEntity(groupId, adminId, GroupRole.ADMIN)));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, memberAId)).thenReturn(Optional.of(memberA));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, memberBId)).thenReturn(Optional.of(memberB));

        groupService.removeMember(groupId, memberAId, ownerId);
        verify(groupMemberRepository).delete(memberA);
        verify(groupMemberCache).removeMember(groupId, memberAId);

        groupService.removeMember(groupId, memberBId, adminId);
        verify(groupMemberRepository).delete(memberB);
        verify(groupMemberCache).removeMember(groupId, memberBId);
    }

    @Test
    void removeMemberRejectsOwnerTargetUnauthorizedCallerAndMissingTarget() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID adminId = UUID.randomUUID();
        UUID regularMemberId = UUID.randomUUID();
        UUID nonMemberId = UUID.randomUUID();

        GroupEntity group = group(groupId, ownerId, "Hiking Club");
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, adminId))
                .thenReturn(Optional.of(new GroupMemberEntity(groupId, adminId, GroupRole.ADMIN)));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, regularMemberId))
                .thenReturn(Optional.of(new GroupMemberEntity(groupId, regularMemberId, GroupRole.MEMBER)));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, nonMemberId)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> groupService.removeMember(groupId, ownerId, adminId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.FAILED_PRECONDITION);

        assertThatThrownBy(() -> groupService.removeMember(groupId, nonMemberId, regularMemberId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);

        assertThatThrownBy(() -> groupService.removeMember(groupId, nonMemberId, ownerId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.NOT_FOUND);

        verify(groupMemberRepository, never()).delete(any());
        verify(groupMemberCache, never()).removeMember(any(), any());
    }

    @Test
    void transferOwnershipUpdatesGroupOwnerAndRolesAtomically() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID newOwnerId = UUID.randomUUID();
        UUID nonMemberId = UUID.randomUUID();

        GroupEntity group = group(groupId, ownerId, "Core Circle");
        GroupMemberEntity oldOwnerMembership = new GroupMemberEntity(groupId, ownerId, GroupRole.OWNER);
        GroupMemberEntity newOwnerMembership = new GroupMemberEntity(groupId, newOwnerId, GroupRole.MEMBER);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, ownerId))
                .thenReturn(Optional.of(oldOwnerMembership));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, newOwnerId))
                .thenReturn(Optional.of(newOwnerMembership));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, nonMemberId)).thenReturn(Optional.empty());
        when(groupRepository.save(any(GroupEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(3L);

        assertThatThrownBy(() -> groupService.transferOwnership(groupId, ownerId, newOwnerId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);

        assertThatThrownBy(() -> groupService.transferOwnership(groupId, ownerId, ownerId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.ABORTED);

        assertThatThrownBy(() -> groupService.transferOwnership(groupId, nonMemberId, ownerId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.NOT_FOUND);

        GroupResponse updated = groupService.transferOwnership(groupId, newOwnerId, ownerId);

        assertThat(updated.ownerId()).isEqualTo(newOwnerId);
        assertThat(updated.updatedAt()).isEqualTo(FIXED_NOW);
        assertThat(updated.memberCount()).isEqualTo(3L);
        assertThat(oldOwnerMembership.getRole()).isEqualTo(GroupRole.ADMIN);
        assertThat(newOwnerMembership.getRole()).isEqualTo(GroupRole.OWNER);
        verify(groupMemberRepository).save(oldOwnerMembership);
        verify(groupMemberRepository).save(newOwnerMembership);
        verify(groupRepository).save(group);
    }

    @Test
    void leaveGroupRemovesNonOwnerAndBlocksOwnerUntilTransfer() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID memberId = UUID.randomUUID();
        UUID outsiderId = UUID.randomUUID();

        GroupEntity group = group(groupId, ownerId, "Builders");
        GroupMemberEntity memberMembership = new GroupMemberEntity(groupId, memberId, GroupRole.MEMBER);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, memberId))
                .thenReturn(Optional.of(memberMembership));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, outsiderId)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> groupService.leaveGroup(groupId, ownerId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.FAILED_PRECONDITION);

        assertThatThrownBy(() -> groupService.leaveGroup(groupId, outsiderId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.NOT_FOUND);

        groupService.leaveGroup(groupId, memberId);

        verify(groupMemberRepository).delete(memberMembership);
        verify(groupMemberCache).removeMember(groupId, memberId);
    }

    private static GroupEntity group(UUID groupId, UUID ownerId, String name) {
        GroupEntity entity = new GroupEntity(name, ownerId, "Description", Map.of());
        entity.setId(groupId);
        entity.setCreatedAt(FIXED_NOW.minusSeconds(3600));
        entity.setUpdatedAt(FIXED_NOW.minusSeconds(3600));
        return entity;
    }
}
