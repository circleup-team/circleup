package com.circleup.group.moderation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.common.rules.RuleSet;
import com.circleup.group.cleanup.GroupCleanupClient;
import com.circleup.group.group.GroupEntity;
import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupMemberResponse;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.group.GroupRole;
import com.circleup.group.group.UserProfileLookup;
import com.circleup.group.grpc.GroupMemberCache;
import com.circleup.group.invites.InviteEntity;
import com.circleup.group.invites.InviteRepository;
import com.circleup.group.invites.InviteStatus;
import com.circleup.group.rules.AuditLogEntity;
import com.circleup.group.rules.AuditLogRepository;
import com.circleup.group.rules.RulesService;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

class GroupModerationServiceTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-28T12:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    private GroupRepository groupRepository;
    private GroupMemberRepository groupMemberRepository;
    private GroupBanRepository groupBanRepository;
    private GroupJoinRequestRepository joinRequestRepository;
    private InviteRepository inviteRepository;
    private RulesService rulesService;
    private GroupMemberCache groupMemberCache;
    private GroupCleanupClient groupCleanupClient;
    private UserProfileLookup userProfileLookup;
    private AuditLogRepository auditLogRepository;
    private GroupModerationService moderationService;

    @BeforeEach
    void setUp() {
        groupRepository = mock(GroupRepository.class);
        groupMemberRepository = mock(GroupMemberRepository.class);
        groupBanRepository = mock(GroupBanRepository.class);
        joinRequestRepository = mock(GroupJoinRequestRepository.class);
        inviteRepository = mock(InviteRepository.class);
        rulesService = mock(RulesService.class);
        groupMemberCache = mock(GroupMemberCache.class);
        groupCleanupClient = mock(GroupCleanupClient.class);
        userProfileLookup = mock(UserProfileLookup.class);
        auditLogRepository = mock(AuditLogRepository.class);

        moderationService = new GroupModerationService(
                groupRepository,
                groupMemberRepository,
                groupBanRepository,
                joinRequestRepository,
                inviteRepository,
                rulesService,
                groupMemberCache,
                groupCleanupClient,
                userProfileLookup,
                auditLogRepository,
                FIXED_CLOCK
        );
    }

    @Test
    void banMemberRequiresOwnerRemovesMemberRejectsPendingRequestAndAudits() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID memberId = UUID.randomUUID();
        GroupEntity group = group(groupId, ownerId);
        GroupMemberEntity member = new GroupMemberEntity(groupId, memberId, GroupRole.MEMBER);
        GroupJoinRequestEntity pending = new GroupJoinRequestEntity(groupId, memberId, null, FIXED_NOW.minusSeconds(60));
        pending.setId(UUID.randomUUID());

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupBanRepository.findById(new GroupBanId(groupId, memberId))).thenReturn(Optional.empty());
        when(groupBanRepository.save(any(GroupBanEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, memberId)).thenReturn(Optional.of(member));
        when(joinRequestRepository.findByGroupIdAndUserIdAndStatus(groupId, memberId, GroupJoinRequestStatus.PENDING))
                .thenReturn(Optional.of(pending));
        when(userProfileLookup.findDisplayNames(List.of(memberId))).thenReturn(Map.of(memberId, "Alex"));
        when(userProfileLookup.findAvatarUrls(List.of(memberId))).thenReturn(Map.of(memberId, "avatar-alex"));

        assertThatThrownBy(() -> moderationService.banMember(groupId, ownerId, "nope", memberId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);

        assertThatThrownBy(() -> moderationService.banMember(groupId, ownerId, "self", ownerId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.FAILED_PRECONDITION);

        GroupBanDto result = moderationService.banMember(groupId, memberId, "  Spam links  ", ownerId);
        assertThat(result.groupId()).isEqualTo(groupId);
        assertThat(result.userId()).isEqualTo(memberId);
        assertThat(result.reason()).isEqualTo("Spam links");
        assertThat(result.displayName()).isEqualTo("Alex");
        assertThat(result.avatarUrl()).isEqualTo("avatar-alex");
        assertThat(pending.getStatus()).isEqualTo(GroupJoinRequestStatus.REJECTED);

        verify(groupMemberRepository).delete(member);
        verify(groupMemberCache).removeMember(groupId, memberId);
        verify(groupCleanupClient).stopUserShares(groupId, memberId);
        verify(joinRequestRepository).save(pending);
        verify(auditLogRepository).save(any(AuditLogEntity.class));
    }

    @Test
    void unbanAndApproveAndRejectJoinRequestsFollowOwnerAndBanGuards() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID applicantId = UUID.randomUUID();
        UUID approveReqId = UUID.randomUUID();
        UUID rejectReqId = UUID.randomUUID();
        UUID inviteId = UUID.randomUUID();
        GroupEntity group = group(groupId, ownerId);
        GroupJoinRequestEntity approveReq = new GroupJoinRequestEntity(groupId, applicantId, inviteId, FIXED_NOW.minusSeconds(30));
        approveReq.setId(approveReqId);
        InviteEntity invite = new InviteEntity(
                groupId, ownerId, applicantId, null, "tok-approve", InviteStatus.PENDING, FIXED_NOW.plusSeconds(3600));
        invite.setId(inviteId);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(joinRequestRepository.findByIdAndGroupId(approveReqId, groupId)).thenReturn(Optional.of(approveReq));
        when(groupBanRepository.existsByGroupIdAndUserId(groupId, applicantId)).thenReturn(false);
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, applicantId)).thenReturn(false);
        when(rulesService.getEffectiveJoinRules(null, null))
                .thenReturn(new RulesService.GroupJoinRules(100, Duration.ZERO, 20));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(1L);
        when(groupMemberRepository.countByUserId(applicantId)).thenReturn(0L);
        when(joinRequestRepository.save(any(GroupJoinRequestEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(inviteRepository.findById(inviteId)).thenReturn(Optional.of(invite));
        when(userProfileLookup.findDisplayNames(List.of(applicantId))).thenReturn(Map.of(applicantId, "Sam"));

        GroupJoinRequestDto approved = moderationService.approveJoinRequest(groupId, approveReqId, ownerId);
        assertThat(approved.status()).isEqualTo(GroupJoinRequestStatus.APPROVED);
        assertThat(approved.displayName()).isEqualTo("Sam");
        assertThat(invite.getStatus()).isEqualTo(InviteStatus.ACCEPTED);

        ArgumentCaptor<GroupMemberEntity> memberCaptor = ArgumentCaptor.forClass(GroupMemberEntity.class);
        verify(groupMemberRepository).save(memberCaptor.capture());
        assertThat(memberCaptor.getValue().getRole()).isEqualTo(GroupRole.MEMBER);
        verify(groupMemberCache).addMember(groupId, applicantId);

        GroupJoinRequestEntity rejectReq = new GroupJoinRequestEntity(groupId, applicantId, null, FIXED_NOW.minusSeconds(10));
        rejectReq.setId(rejectReqId);
        when(joinRequestRepository.findByIdAndGroupId(rejectReqId, groupId)).thenReturn(Optional.of(rejectReq));

        GroupJoinRequestDto rejected = moderationService.rejectJoinRequest(groupId, rejectReqId, ownerId);
        assertThat(rejected.status()).isEqualTo(GroupJoinRequestStatus.REJECTED);

        GroupBanEntity existingBan = new GroupBanEntity(groupId, applicantId, ownerId, "ban", FIXED_NOW);
        when(groupBanRepository.findById(new GroupBanId(groupId, applicantId))).thenReturn(Optional.of(existingBan));
        moderationService.unbanMember(groupId, applicantId, ownerId);
        verify(groupBanRepository).delete(existingBan);
    }

    @Test
    void muteAndUnmuteMemberValidateInputsAndPersistCooldown() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID memberId = UUID.randomUUID();
        GroupEntity group = group(groupId, ownerId);
        GroupMemberEntity member = new GroupMemberEntity(groupId, memberId, GroupRole.MEMBER);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, memberId)).thenReturn(Optional.of(member));
        when(groupMemberRepository.save(any(GroupMemberEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(userProfileLookup.findDisplayNames(List.of(memberId))).thenReturn(Map.of(memberId, "Taylor"));

        assertThatThrownBy(() -> moderationService.muteMember(groupId, ownerId, new MuteMemberRequest(3600, false), ownerId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.FAILED_PRECONDITION);

        assertThatThrownBy(() -> moderationService.muteMember(groupId, memberId, new MuteMemberRequest(10, false), ownerId))
                .isInstanceOf(IllegalArgumentException.class);

        GroupMemberResponse timed = moderationService.muteMember(groupId, memberId, new MuteMemberRequest(3600, false), ownerId);
        assertThat(timed.chatMuted()).isTrue();
        assertThat(timed.chatMutedUntil()).isEqualTo(FIXED_NOW.plusSeconds(3600));

        GroupMemberResponse permanent = moderationService.muteMember(groupId, memberId, new MuteMemberRequest(null, true), ownerId);
        assertThat(permanent.chatMuted()).isTrue();
        assertThat(permanent.chatMutedUntil()).isNull();

        moderationService.unmuteMember(groupId, memberId, ownerId);
        assertThat(member.isChatMutedAt(FIXED_NOW)).isFalse();
        assertThat(member.isChatMutedForever()).isFalse();
        assertThat(member.getChatMutedUntil()).isNull();
    }

    private static GroupEntity group(UUID id, UUID ownerId) {
        GroupEntity group = new GroupEntity("Moderation Club", ownerId, "Rules", Map.of());
        group.setId(id);
        return group;
    }
}
