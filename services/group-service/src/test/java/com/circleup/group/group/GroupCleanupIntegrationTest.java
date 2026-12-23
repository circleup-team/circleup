package com.circleup.group.group;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.group.cleanup.GroupCleanupClient;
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

class GroupCleanupIntegrationTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-23T09:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    private GroupRepository groupRepository;
    private GroupMemberRepository groupMemberRepository;
    private GroupMemberCache groupMemberCache;
    private GroupCleanupClient groupCleanupClient;
    private GroupService groupService;

    @BeforeEach
    void setUp() {
        groupRepository = mock(GroupRepository.class);
        groupMemberRepository = mock(GroupMemberRepository.class);
        groupMemberCache = mock(GroupMemberCache.class);
        groupCleanupClient = mock(GroupCleanupClient.class);
        groupService = new GroupService(
                groupRepository,
                groupMemberRepository,
                groupMemberCache,
                groupCleanupClient,
                FIXED_CLOCK
        );
    }

    @Test
    void removeMemberInvokesStopUserSharesForTargetUser() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID memberId = UUID.randomUUID();
        GroupEntity group = new GroupEntity("Hikers", ownerId, null, Map.of());
        group.setId(groupId);
        GroupMemberEntity member = new GroupMemberEntity(groupId, memberId, GroupRole.MEMBER);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, memberId)).thenReturn(Optional.of(member));

        groupService.removeMember(groupId, memberId, ownerId);

        verify(groupMemberRepository).delete(member);
        verify(groupMemberCache).removeMember(groupId, memberId);
        verify(groupCleanupClient).stopUserShares(groupId, memberId);
        verify(groupCleanupClient, never()).cleanupDeletedGroup(any());
    }

    @Test
    void leaveGroupInvokesStopUserSharesForLeavingActor() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID actorId = UUID.randomUUID();
        GroupEntity group = new GroupEntity("Hikers", ownerId, null, Map.of());
        group.setId(groupId);
        GroupMemberEntity member = new GroupMemberEntity(groupId, actorId, GroupRole.MEMBER);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, actorId)).thenReturn(Optional.of(member));

        groupService.leaveGroup(groupId, actorId);

        verify(groupMemberRepository).delete(member);
        verify(groupMemberCache).removeMember(groupId, actorId);
        verify(groupCleanupClient).stopUserShares(groupId, actorId);
        verify(groupCleanupClient, never()).cleanupDeletedGroup(any());
    }

    @Test
    void deleteGroupInvokesFullDownstreamCleanupAndSkipsOnUnauthorizedFailure() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID outsiderId = UUID.randomUUID();
        GroupEntity group = new GroupEntity("Hikers", ownerId, null, Map.of());
        group.setId(groupId);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));

        assertThatThrownBy(() -> groupService.deleteGroup(groupId, outsiderId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);
        verifyNoInteractions(groupCleanupClient);

        groupService.deleteGroup(groupId, ownerId);

        verify(groupRepository).delete(group);
        verify(groupMemberCache).invalidate(groupId);
        verify(groupCleanupClient).cleanupDeletedGroup(groupId);
    }

    @Test
    void frozenGroupBlocksUpdatesAndMemberRemovals() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID memberId = UUID.randomUUID();
        GroupEntity group = new GroupEntity("Frozen Club", ownerId, null, Map.of());
        group.setId(groupId);
        group.setFrozen(true);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));

        assertThatThrownBy(() -> groupService.updateGroup(
                groupId, new UpdateGroupRequest("New Name", null, null), ownerId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.FAILED_PRECONDITION);

        assertThatThrownBy(() -> groupService.removeMember(groupId, memberId, ownerId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.FAILED_PRECONDITION);

        verifyNoInteractions(groupCleanupClient);
    }
}
