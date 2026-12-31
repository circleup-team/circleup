package com.circleup.group.permissions;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.group.group.GroupEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.rules.AuditLogEntity;
import com.circleup.group.rules.AuditLogRepository;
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

class GroupPermissionsServiceTest {

    private static final Instant FIXED_INSTANT = Instant.parse("2026-12-28T10:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_INSTANT, ZoneOffset.UTC);

    private GroupPermissionsRepository permissionsRepository;
    private GroupRepository groupRepository;
    private GroupMemberRepository memberRepository;
    private AuditLogRepository auditLogRepository;
    private GroupPermissionsCache cache;
    private GroupPermissionsService service;

    @BeforeEach
    void setUp() {
        permissionsRepository = mock(GroupPermissionsRepository.class);
        groupRepository = mock(GroupRepository.class);
        memberRepository = mock(GroupMemberRepository.class);
        auditLogRepository = mock(AuditLogRepository.class);
        cache = mock(GroupPermissionsCache.class);
        service = new GroupPermissionsService(
                permissionsRepository,
                groupRepository,
                memberRepository,
                auditLogRepository,
                cache,
                FIXED_CLOCK
        );
        when(cache.get(any())).thenReturn(Optional.empty());
    }

    @Test
    void getPermissionsReturnsOwnerOnlyDefaultsForMemberAndRejectsOutsider() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID memberId = UUID.randomUUID();
        UUID outsiderId = UUID.randomUUID();
        GroupEntity group = new GroupEntity("Trip", ownerId, null, Map.of());
        group.setId(groupId);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(memberRepository.existsByGroupIdAndUserId(groupId, memberId)).thenReturn(true);
        when(memberRepository.existsByGroupIdAndUserId(groupId, outsiderId)).thenReturn(false);
        when(permissionsRepository.findById(groupId)).thenReturn(Optional.empty());

        GroupPermissionsDto dto = service.getPermissions(groupId, memberId);
        assertThat(dto.sendMessagesMode()).isEqualTo(GroupAccessMode.OWNER_ONLY);
        assertThat(dto.editInfoMode()).isEqualTo(GroupAccessMode.OWNER_ONLY);
        assertThat(dto.inviteMembersMode()).isEqualTo(GroupAccessMode.OWNER_ONLY);
        assertThat(dto.approveNewMembers()).isFalse();
        assertThat(dto.allowMemberMedia()).isTrue();
        assertThat(dto.allowMemberFiles()).isTrue();
        assertThat(dto.allowMemberVoice()).isTrue();
        assertThat(dto.allowMemberPolls()).isTrue();
        assertThat(dto.slowModeSeconds()).isZero();

        assertThatThrownBy(() -> service.getPermissions(groupId, outsiderId))
                .isInstanceOf(StatusRuntimeException.class)
                .satisfies(ex -> assertThat(((StatusRuntimeException) ex).getStatus().getCode())
                        .isEqualTo(Status.Code.PERMISSION_DENIED));
    }

    @Test
    void updatePermissionsAllowsOwnerAndStrictlyRejectsNonOwners() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID otherMemberId = UUID.randomUUID();
        GroupEntity group = new GroupEntity("Trip", ownerId, null, Map.of());
        group.setId(groupId);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(permissionsRepository.findById(groupId)).thenReturn(Optional.empty());
        when(permissionsRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        UpdateGroupPermissionsRequest request = new UpdateGroupPermissionsRequest(
                GroupAccessMode.EVERYONE,
                null,
                GroupAccessMode.EVERYONE,
                true,
                false,
                true,
                false,
                false,
                null,
                15
        );

        assertThatThrownBy(() -> service.updatePermissions(groupId, request, otherMemberId))
                .isInstanceOf(StatusRuntimeException.class)
                .satisfies(ex -> assertThat(((StatusRuntimeException) ex).getStatus().getCode())
                        .isEqualTo(Status.Code.PERMISSION_DENIED));
        verify(permissionsRepository, never()).save(any());

        GroupPermissionsDto updated = service.updatePermissions(groupId, request, ownerId);
        assertThat(updated.sendMessagesMode()).isEqualTo(GroupAccessMode.EVERYONE);
        assertThat(updated.editInfoMode()).isEqualTo(GroupAccessMode.OWNER_ONLY);
        assertThat(updated.inviteMembersMode()).isEqualTo(GroupAccessMode.EVERYONE);
        assertThat(updated.approveNewMembers()).isTrue();
        assertThat(updated.allowMemberMedia()).isFalse();
        assertThat(updated.allowMemberFiles()).isTrue();
        assertThat(updated.allowMemberVoice()).isFalse();
        assertThat(updated.allowMemberPolls()).isFalse();
        assertThat(updated.slowModeSeconds()).isEqualTo(15);

        verify(auditLogRepository).save(any(AuditLogEntity.class));
        verify(cache).put(updated);
    }

    @Test
    void updatePermissionsValidatesSlowModeAndFrozenState() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        GroupEntity group = new GroupEntity("Trip", ownerId, null, Map.of());
        group.setId(groupId);
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));

        assertThatThrownBy(() -> service.updatePermissions(
                groupId,
                new UpdateGroupPermissionsRequest(null, null, null, null, null, null, null, null, null, null),
                ownerId
        )).isInstanceOf(IllegalArgumentException.class);

        assertThatThrownBy(() -> service.updatePermissions(
                groupId,
                new UpdateGroupPermissionsRequest(null, null, null, null, null, null, null, null, null, 25),
                ownerId
        )).isInstanceOf(IllegalArgumentException.class);

        group.setFrozen(true);
        assertThatThrownBy(() -> service.updatePermissions(
                groupId,
                new UpdateGroupPermissionsRequest(GroupAccessMode.EVERYONE, null, null, null, null, null, null, null, null, null),
                ownerId
        )).isInstanceOf(StatusRuntimeException.class)
                .satisfies(ex -> assertThat(((StatusRuntimeException) ex).getStatus().getCode())
                        .isEqualTo(Status.Code.FAILED_PRECONDITION));
    }
}
