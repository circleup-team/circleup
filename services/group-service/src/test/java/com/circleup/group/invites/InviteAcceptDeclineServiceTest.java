package com.circleup.group.invites;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.group.group.GroupEntity;
import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.group.GroupRole;
import com.circleup.group.rules.RulesService;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

class InviteAcceptDeclineServiceTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-21T12:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
    private static final Instant ELIGIBLE_CREATED_AT = FIXED_NOW.minus(Duration.ofDays(30));

    private InviteRepository inviteRepository;
    private GroupRepository groupRepository;
    private GroupMemberRepository groupMemberRepository;
    private RulesService rulesService;
    private InviteService inviteService;

    @BeforeEach
    void setUp() {
        inviteRepository = mock(InviteRepository.class);
        groupRepository = mock(GroupRepository.class);
        groupMemberRepository = mock(GroupMemberRepository.class);
        rulesService = mock(RulesService.class);
        inviteService = new InviteService(
                inviteRepository,
                groupRepository,
                groupMemberRepository,
                rulesService,
                FIXED_CLOCK,
                () -> "unused-code"
        );
    }

    @Test
    void acceptInviteByTokenMarksAcceptedAndInsertsMemberWhenAllRulesPass() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID inviteeId = UUID.randomUUID();
        UUID inviteId = UUID.randomUUID();
        GroupEntity group = group(groupId, ownerId, "Weekend Hikers", Map.of("region", "EU", "orgId", "org-1"));
        InviteEntity invite = new InviteEntity(
                groupId, ownerId, null, null, "join-code-1", InviteStatus.PENDING, FIXED_NOW.plusSeconds(3600)
        );
        invite.setId(inviteId);
        invite.setCreatedAt(FIXED_NOW.minusSeconds(120));

        when(inviteRepository.findByToken("join-code-1")).thenReturn(Optional.of(invite));
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, inviteeId)).thenReturn(false);
        when(rulesService.getEffectiveJoinRules("org-1", "EU"))
                .thenReturn(new RulesService.GroupJoinRules(10, Duration.ofHours(24), 5));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(4L);
        when(groupMemberRepository.countByUserId(inviteeId)).thenReturn(2L);
        when(inviteRepository.save(any(InviteEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(groupMemberRepository.save(any(GroupMemberEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        InviteResponse response = inviteService.acceptInvite("join-code-1", inviteeId, ELIGIBLE_CREATED_AT);

        assertThat(response.status()).isEqualTo(InviteStatus.ACCEPTED);
        assertThat(response.inviteeUserId()).isEqualTo(inviteeId);
        assertThat(response.groupName()).isEqualTo("Weekend Hikers");

        ArgumentCaptor<GroupMemberEntity> memberCaptor = ArgumentCaptor.forClass(GroupMemberEntity.class);
        verify(groupMemberRepository).save(memberCaptor.capture());
        assertThat(memberCaptor.getValue().getGroupId()).isEqualTo(groupId);
        assertThat(memberCaptor.getValue().getUserId()).isEqualTo(inviteeId);
        assertThat(memberCaptor.getValue().getRole()).isEqualTo(GroupRole.MEMBER);
        assertThat(memberCaptor.getValue().getJoinedAt()).isEqualTo(FIXED_NOW);
    }

    @Test
    void acceptInviteByUuidFailsWhenExpired() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID inviteeId = UUID.randomUUID();
        UUID inviteId = UUID.randomUUID();
        InviteEntity expired = new InviteEntity(
                groupId, ownerId, inviteeId, "u@example.com", "exp-1", InviteStatus.PENDING, FIXED_NOW.minusSeconds(1)
        );
        expired.setId(inviteId);
        when(inviteRepository.findById(inviteId)).thenReturn(Optional.of(expired));

        assertThatThrownBy(() -> inviteService.acceptInvite(inviteId.toString(), inviteeId, ELIGIBLE_CREATED_AT))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.FAILED_PRECONDITION);

        verify(inviteRepository, never()).save(any());
        verify(groupMemberRepository, never()).save(any());
    }

    @Test
    void acceptInviteFailsWhenGroupReachedMaxSize() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID inviteeId = UUID.randomUUID();
        InviteEntity invite = new InviteEntity(
                groupId, ownerId, inviteeId, "u@example.com", "full-1", InviteStatus.PENDING, FIXED_NOW.plusSeconds(300)
        );
        invite.setId(UUID.randomUUID());

        when(inviteRepository.findByToken("full-1")).thenReturn(Optional.of(invite));
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group(groupId, ownerId, "Full Club", Map.of())));
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, inviteeId)).thenReturn(false);
        when(rulesService.getEffectiveJoinRules(null, null))
                .thenReturn(new RulesService.GroupJoinRules(5, Duration.ofHours(24), 10));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(5L);

        assertThatThrownBy(() -> inviteService.acceptInvite("full-1", inviteeId, ELIGIBLE_CREATED_AT))
                .isInstanceOf(StatusRuntimeException.class)
                .satisfies(ex -> {
                    StatusRuntimeException sre = (StatusRuntimeException) ex;
                    assertThat(sre.getStatus().getCode()).isEqualTo(Status.Code.FAILED_PRECONDITION);
                    assertThat(sre.getStatus().getDescription()).contains("maximum size");
                });

        verify(inviteRepository, never()).save(any());
        verify(groupMemberRepository, never()).save(any());
    }

    @Test
    void acceptInviteFailsWhenUserAccountBelowMinimumJoinAge() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID inviteeId = UUID.randomUUID();
        InviteEntity invite = new InviteEntity(
                groupId, ownerId, inviteeId, "u@example.com", "age-1", InviteStatus.PENDING, FIXED_NOW.plusSeconds(300)
        );
        invite.setId(UUID.randomUUID());

        when(inviteRepository.findByToken("age-1")).thenReturn(Optional.of(invite));
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group(groupId, ownerId, "Club", Map.of())));
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, inviteeId)).thenReturn(false);
        when(rulesService.getEffectiveJoinRules(null, null))
                .thenReturn(new RulesService.GroupJoinRules(50, Duration.ofHours(24), 10));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(2L);

        Instant tooRecent = FIXED_NOW.minus(Duration.ofHours(23));
        assertThatThrownBy(() -> inviteService.acceptInvite("age-1", inviteeId, tooRecent))
                .isInstanceOf(StatusRuntimeException.class)
                .satisfies(ex -> {
                    StatusRuntimeException sre = (StatusRuntimeException) ex;
                    assertThat(sre.getStatus().getCode()).isEqualTo(Status.Code.FAILED_PRECONDITION);
                    assertThat(sre.getStatus().getDescription()).contains("minimum join age");
                });

        verify(inviteRepository, never()).save(any());
        verify(groupMemberRepository, never()).save(any());
    }

    @Test
    void acceptInviteFailsWhenUserReachedMaxGroupsLimit() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID inviteeId = UUID.randomUUID();
        InviteEntity invite = new InviteEntity(
                groupId, ownerId, inviteeId, "u@example.com", "limit-1", InviteStatus.PENDING, FIXED_NOW.plusSeconds(300)
        );
        invite.setId(UUID.randomUUID());

        when(inviteRepository.findByToken("limit-1")).thenReturn(Optional.of(invite));
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group(groupId, ownerId, "Club", Map.of())));
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, inviteeId)).thenReturn(false);
        when(rulesService.getEffectiveJoinRules(null, null))
                .thenReturn(new RulesService.GroupJoinRules(50, Duration.ofHours(24), 3));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(2L);
        when(groupMemberRepository.countByUserId(inviteeId)).thenReturn(3L);

        assertThatThrownBy(() -> inviteService.acceptInvite("limit-1", inviteeId, ELIGIBLE_CREATED_AT))
                .isInstanceOf(StatusRuntimeException.class)
                .satisfies(ex -> {
                    StatusRuntimeException sre = (StatusRuntimeException) ex;
                    assertThat(sre.getStatus().getCode()).isEqualTo(Status.Code.FAILED_PRECONDITION);
                    assertThat(sre.getStatus().getDescription()).contains("maximum group limit");
                });

        verify(inviteRepository, never()).save(any());
        verify(groupMemberRepository, never()).save(any());
    }

    @Test
    void acceptInviteFailsWhenUserIsAlreadyMemberOrWrongRecipient() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID inviteeId = UUID.randomUUID();
        UUID otherUserId = UUID.randomUUID();
        InviteEntity invite = new InviteEntity(
                groupId, ownerId, inviteeId, "u@example.com", "member-1", InviteStatus.PENDING, FIXED_NOW.plusSeconds(300)
        );
        invite.setId(UUID.randomUUID());

        when(inviteRepository.findByToken("member-1")).thenReturn(Optional.of(invite));
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group(groupId, ownerId, "Club", Map.of())));
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, inviteeId)).thenReturn(true);

        assertThatThrownBy(() -> inviteService.acceptInvite("member-1", otherUserId, ELIGIBLE_CREATED_AT))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);

        assertThatThrownBy(() -> inviteService.acceptInvite("member-1", inviteeId, ELIGIBLE_CREATED_AT))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.ALREADY_EXISTS);

        verify(inviteRepository, never()).save(any());
        verify(groupMemberRepository, never()).save(any());
    }

    @Test
    void declineInviteMarksDeclinedAndEnforcesOwnershipAndPendingState() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID inviteeId = UUID.randomUUID();
        UUID otherUserId = UUID.randomUUID();
        UUID inviteId = UUID.randomUUID();
        InviteEntity invite = new InviteEntity(
                groupId, ownerId, inviteeId, "u@example.com", "dec-1", InviteStatus.PENDING, FIXED_NOW.plusSeconds(300)
        );
        invite.setId(inviteId);
        invite.setCreatedAt(FIXED_NOW.minusSeconds(60));

        when(inviteRepository.findById(inviteId)).thenReturn(Optional.of(invite));
        when(inviteRepository.findByToken("dec-1")).thenReturn(Optional.of(invite));
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group(groupId, ownerId, "Book Club", Map.of())));
        when(inviteRepository.save(any(InviteEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        assertThatThrownBy(() -> inviteService.declineInvite(inviteId.toString(), otherUserId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);

        assertThatThrownBy(() -> inviteService.declineInvite("dec-1", ownerId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);

        InviteResponse declined = inviteService.declineInvite("dec-1", inviteeId);
        assertThat(declined.status()).isEqualTo(InviteStatus.DECLINED);
        assertThat(declined.groupName()).isEqualTo("Book Club");
        verify(groupMemberRepository, never()).save(any());

        // Second decline -> FAILED_PRECONDITION
        assertThatThrownBy(() -> inviteService.declineInvite(inviteId.toString(), inviteeId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.FAILED_PRECONDITION);
    }

    private static GroupEntity group(UUID id, UUID ownerId, String name, Map<String, Object> metadata) {
        GroupEntity group = new GroupEntity(name, ownerId, "Desc", metadata);
        group.setId(id);
        return group;
    }
}
