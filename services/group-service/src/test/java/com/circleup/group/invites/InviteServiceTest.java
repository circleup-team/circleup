package com.circleup.group.invites;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.group.group.GroupEntity;
import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.group.GroupRole;
import com.circleup.group.moderation.GroupBanRepository;
import com.circleup.group.moderation.GroupJoinRequestEntity;
import com.circleup.group.moderation.GroupJoinRequestRepository;
import com.circleup.group.moderation.GroupJoinRequestStatus;
import com.circleup.group.permissions.GroupAccessMode;
import com.circleup.group.permissions.GroupPermissionsDto;
import com.circleup.group.permissions.GroupPermissionsService;
import com.circleup.group.rules.RulesService;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;

class InviteServiceTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-21T12:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
    private static final String FIXED_INVITE_CODE = "sample-code-1";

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
                () -> FIXED_INVITE_CODE
        );
    }

    @Test
    void createLinkInviteByOwnerUsesDefaultExpirationAndGeneratedToken() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        GroupEntity group = group(groupId, ownerId, "Weekend Hikers", "Mountain trips");
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(inviteRepository.save(any(InviteEntity.class))).thenAnswer(inv -> {
            InviteEntity saved = inv.getArgument(0);
            saved.setId(UUID.randomUUID());
            return saved;
        });

        InviteResponse response = inviteService.createInvite(
                groupId,
                new CreateInviteRequest(InviteChannel.LINK, null, null, null, null),
                ownerId
        );

        assertThat(response.groupId()).isEqualTo(groupId);
        assertThat(response.groupName()).isEqualTo("Weekend Hikers");
        assertThat(response.invitedBy()).isEqualTo(ownerId);
        assertThat(response.channel()).isEqualTo(InviteChannel.LINK);
        assertThat(response.inviteeContact()).isNull();
        assertThat(response.token()).isEqualTo(FIXED_INVITE_CODE);
        assertThat(response.status()).isEqualTo(InviteStatus.PENDING);
        assertThat(response.expiresAt()).isEqualTo(FIXED_NOW.plus(7, ChronoUnit.DAYS));
    }

    @Test
    void createEmailAndPhoneInvitesRequireOwnerUnderDefaultRules() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID adminId = UUID.randomUUID();
        UUID inviteeId = UUID.randomUUID();
        GroupEntity group = group(groupId, ownerId, "Book Club", null);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, adminId))
                .thenReturn(Optional.of(new GroupMemberEntity(groupId, adminId, GroupRole.ADMIN)));
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, inviteeId)).thenReturn(false);
        when(inviteRepository.save(any(InviteEntity.class))).thenAnswer(inv -> {
            InviteEntity saved = inv.getArgument(0);
            saved.setId(UUID.randomUUID());
            return saved;
        });

        assertThatThrownBy(() -> inviteService.createInvite(
                groupId,
                new CreateInviteRequest(InviteChannel.EMAIL, "Alice@Example.com", inviteeId, null, 24),
                adminId
        ))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);

        InviteResponse emailInvite = inviteService.createInvite(
                groupId,
                new CreateInviteRequest(InviteChannel.EMAIL, "  Alice.Example@Example.COM ", inviteeId, null, 24),
                ownerId
        );
        assertThat(emailInvite.channel()).isEqualTo(InviteChannel.EMAIL);
        assertThat(emailInvite.inviteeContact()).isEqualTo("alice.example@example.com");
        assertThat(emailInvite.inviteeUserId()).isEqualTo(inviteeId);
        assertThat(emailInvite.expiresAt()).isEqualTo(FIXED_NOW.plus(24, ChronoUnit.HOURS));

        Instant explicitExpiry = FIXED_NOW.plus(48, ChronoUnit.HOURS);
        InviteResponse phoneInvite = inviteService.createInvite(
                groupId,
                new CreateInviteRequest(InviteChannel.PHONE, "+1 (415) 555-2671", null, explicitExpiry, null),
                ownerId
        );
        assertThat(phoneInvite.channel()).isEqualTo(InviteChannel.PHONE);
        assertThat(phoneInvite.inviteeContact()).isEqualTo("+14155552671");
        assertThat(phoneInvite.expiresAt()).isEqualTo(explicitExpiry);
    }

    @Test
    void inviteMembersModeEveryoneLetsMembersCreateListAndCancelOwnInvites() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID memberId = UUID.randomUUID();
        UUID otherMemberId = UUID.randomUUID();
        UUID outsiderId = UUID.randomUUID();
        UUID ownerInviteId = UUID.randomUUID();
        UUID memberInviteId = UUID.randomUUID();
        GroupEntity group = group(groupId, ownerId, "Hiking Club", null);

        GroupPermissionsService permissionsService = mock(GroupPermissionsService.class);
        when(permissionsService.getPermissionsInternal(groupId)).thenReturn(new GroupPermissionsDto(
                groupId,
                GroupAccessMode.OWNER_ONLY,
                GroupAccessMode.OWNER_ONLY,
                GroupAccessMode.EVERYONE,
                false,
                true,
                true,
                true,
                true,
                false,
                0
        ));
        inviteService.setGroupPermissionsService(permissionsService);

        InviteEntity ownerInvite = new InviteEntity(
                groupId, ownerId, null, null, "owner-tok", InviteStatus.PENDING, FIXED_NOW.plusSeconds(600)
        );
        ownerInvite.setId(ownerInviteId);
        InviteEntity memberInvite = new InviteEntity(
                groupId, memberId, null, null, "member-tok", InviteStatus.PENDING, FIXED_NOW.plusSeconds(600)
        );
        memberInvite.setId(memberInviteId);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, memberId)).thenReturn(true);
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, otherMemberId)).thenReturn(true);
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, outsiderId)).thenReturn(false);
        when(inviteRepository.findByGroupId(eq(groupId), any()))
                .thenReturn(new PageImpl<>(List.of(ownerInvite, memberInvite)));
        when(inviteRepository.findByIdAndGroupId(ownerInviteId, groupId)).thenReturn(Optional.of(ownerInvite));
        when(inviteRepository.findByIdAndGroupId(memberInviteId, groupId)).thenReturn(Optional.of(memberInvite));
        when(inviteRepository.save(any(InviteEntity.class))).thenAnswer(inv -> {
            InviteEntity saved = inv.getArgument(0);
            if (saved.getId() == null) {
                saved.setId(UUID.randomUUID());
            }
            return saved;
        });

        InviteResponse createdByMember = inviteService.createInvite(
                groupId,
                new CreateInviteRequest(InviteChannel.LINK, null, null, null, null),
                memberId
        );
        assertThat(createdByMember.invitedBy()).isEqualTo(memberId);
        assertThat(inviteService.listGroupInvites(groupId, memberId, null, PageRequest.of(0, 10)).getTotalElements())
                .isEqualTo(2);

        assertThatThrownBy(() -> inviteService.createInvite(
                groupId,
                new CreateInviteRequest(InviteChannel.LINK, null, null, null, null),
                outsiderId
        ))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);

        // Other member cannot cancel another user's invite; creator or owner can.
        assertThatThrownBy(() -> inviteService.cancelInvite(groupId, memberInviteId, otherMemberId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);

        InviteResponse cancelledByCreator = inviteService.cancelInvite(groupId, memberInviteId, memberId);
        assertThat(cancelledByCreator.status()).isEqualTo(InviteStatus.REVOKED);

        InviteResponse cancelledByOwner = inviteService.cancelInvite(groupId, ownerInviteId, ownerId);
        assertThat(cancelledByOwner.status()).isEqualTo(InviteStatus.REVOKED);
    }

    @Test
    void createInviteRejectsUnauthorizedUsersInvalidInputsAndExistingMembers() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID memberId = UUID.randomUUID();
        UUID existingUserId = UUID.randomUUID();
        GroupEntity group = group(groupId, ownerId, "Club", null);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, memberId))
                .thenReturn(Optional.of(new GroupMemberEntity(groupId, memberId, GroupRole.MEMBER)));
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, existingUserId)).thenReturn(true);

        assertThatThrownBy(() -> inviteService.createInvite(
                groupId,
                new CreateInviteRequest(InviteChannel.LINK, null, null, null, null),
                memberId
        ))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);

        assertThatThrownBy(() -> inviteService.createInvite(
                groupId,
                new CreateInviteRequest(InviteChannel.LINK, "someone@example.com", null, null, null),
                ownerId
        )).isInstanceOf(IllegalArgumentException.class);

        assertThatThrownBy(() -> inviteService.createInvite(
                groupId,
                new CreateInviteRequest(InviteChannel.EMAIL, "not-an-email", null, null, null),
                ownerId
        )).isInstanceOf(IllegalArgumentException.class);

        assertThatThrownBy(() -> inviteService.createInvite(
                groupId,
                new CreateInviteRequest(InviteChannel.PHONE, "123", null, null, null),
                ownerId
        )).isInstanceOf(IllegalArgumentException.class);

        assertThatThrownBy(() -> inviteService.createInvite(
                groupId,
                new CreateInviteRequest(InviteChannel.EMAIL, "a@b.com", null, FIXED_NOW.minusSeconds(10), null),
                ownerId
        )).isInstanceOf(IllegalArgumentException.class);

        assertThatThrownBy(() -> inviteService.createInvite(
                groupId,
                new CreateInviteRequest(InviteChannel.EMAIL, "a@b.com", existingUserId, null, null),
                ownerId
        ))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.ALREADY_EXISTS);

        verify(inviteRepository, never()).save(any());
    }

    @Test
    void previewInviteReturnsGroupSummaryAndEffectiveStatus() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        GroupEntity group = group(groupId, ownerId, "Photography", "Outdoor shoots");

        InviteEntity active = new InviteEntity(
                groupId, ownerId, null, null, "active-tok", InviteStatus.PENDING, FIXED_NOW.plusSeconds(3600)
        );
        InviteEntity expiredPending = new InviteEntity(
                groupId, ownerId, null, null, "expired-tok", InviteStatus.PENDING, FIXED_NOW.minusSeconds(1)
        );

        when(inviteRepository.findByToken("active-tok")).thenReturn(Optional.of(active));
        when(inviteRepository.findByToken("expired-tok")).thenReturn(Optional.of(expiredPending));
        when(inviteRepository.findByToken("missing-tok")).thenReturn(Optional.empty());
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(12L);

        InvitePreviewResponse activePreview = inviteService.getInvitePreview("active-tok");
        assertThat(activePreview.groupId()).isEqualTo(groupId);
        assertThat(activePreview.groupName()).isEqualTo("Photography");
        assertThat(activePreview.groupDescription()).isEqualTo("Outdoor shoots");
        assertThat(activePreview.memberCount()).isEqualTo(12L);
        assertThat(activePreview.status()).isEqualTo(InviteStatus.PENDING);

        InvitePreviewResponse expiredPreview = inviteService.getInvitePreview("expired-tok");
        assertThat(expiredPreview.status()).isEqualTo(InviteStatus.EXPIRED);

        assertThatThrownBy(() -> inviteService.getInvitePreview("missing-tok"))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.NOT_FOUND);
    }

    @Test
    void listMyInvitesAndListGroupInvitesReturnPagedInvitesWithEffectiveStatuses() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID userId = UUID.randomUUID();
        GroupEntity group = group(groupId, ownerId, "Runners", null);
        PageRequest pageable = PageRequest.of(0, 10);

        InviteEntity overdue = new InviteEntity(
                groupId, ownerId, userId, "runner@example.com", "tok-1", InviteStatus.PENDING, FIXED_NOW.minusSeconds(5)
        );
        overdue.setId(UUID.randomUUID());
        overdue.setCreatedAt(FIXED_NOW.minusSeconds(100));

        when(inviteRepository.findByInviteeUserId(userId, pageable))
                .thenReturn(new PageImpl<>(List.of(overdue), pageable, 1));
        when(groupRepository.findAllById(List.of(groupId))).thenReturn(List.of(group));

        Page<InviteResponse> myInvites = inviteService.listMyInvites(userId, null, pageable);
        assertThat(myInvites.getContent()).hasSize(1);
        assertThat(myInvites.getContent().get(0).groupName()).isEqualTo("Runners");
        assertThat(myInvites.getContent().get(0).status()).isEqualTo(InviteStatus.EXPIRED);

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(inviteRepository.findByGroupIdAndStatusAndExpiresAtAfter(groupId, InviteStatus.PENDING, FIXED_NOW, pageable))
                .thenReturn(Page.empty(pageable));

        Page<InviteResponse> pendingGroupInvites =
                inviteService.listGroupInvites(groupId, ownerId, InviteStatus.PENDING, pageable);
        assertThat(pendingGroupInvites).isEmpty();
    }

    @Test
    void cancelInviteRevokesPendingInviteAndRejectsInvalidTransitions() {
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID inviteId = UUID.randomUUID();
        UUID nonOwnerId = UUID.randomUUID();
        GroupEntity group = group(groupId, ownerId, "Chess", null);

        InviteEntity pending = new InviteEntity(
                groupId, ownerId, null, null, "tok-cancel", InviteStatus.PENDING, FIXED_NOW.plusSeconds(300)
        );
        pending.setId(inviteId);
        pending.setCreatedAt(FIXED_NOW.minusSeconds(60));

        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(groupMemberRepository.findByGroupIdAndUserId(groupId, nonOwnerId)).thenReturn(Optional.empty());
        when(inviteRepository.findByIdAndGroupId(inviteId, groupId)).thenReturn(Optional.of(pending));
        when(inviteRepository.save(any(InviteEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        assertThatThrownBy(() -> inviteService.cancelInvite(groupId, inviteId, nonOwnerId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);

        InviteResponse revoked = inviteService.cancelInvite(groupId, inviteId, ownerId);
        assertThat(revoked.status()).isEqualTo(InviteStatus.REVOKED);

        // Already revoked -> FAILED_PRECONDITION
        assertThatThrownBy(() -> inviteService.cancelInvite(groupId, inviteId, ownerId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.FAILED_PRECONDITION);

        // Expired pending -> FAILED_PRECONDITION
        UUID expiredId = UUID.randomUUID();
        InviteEntity expired = new InviteEntity(
                groupId, ownerId, null, null, "tok-exp", InviteStatus.PENDING, FIXED_NOW.minusSeconds(1)
        );
        expired.setId(expiredId);
        when(inviteRepository.findByIdAndGroupId(expiredId, groupId)).thenReturn(Optional.of(expired));

        assertThatThrownBy(() -> inviteService.cancelInvite(groupId, expiredId, ownerId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.FAILED_PRECONDITION);
    }

    @Test
    void acceptInviteBlocksBannedUsersAndQueuesPendingJoinRequestWhenApprovalEnabled() {
        InviteService moderatedInvites = new InviteService(
                inviteRepository,
                groupRepository,
                groupMemberRepository,
                rulesService,
                null,
                userId -> FIXED_NOW.minus(10, ChronoUnit.DAYS),
                org.springframework.transaction.support.TransactionOperations.withoutTransaction(),
                FIXED_CLOCK,
                () -> FIXED_INVITE_CODE
        );
        GroupBanRepository banRepo = mock(GroupBanRepository.class);
        GroupJoinRequestRepository joinReqRepo = mock(GroupJoinRequestRepository.class);
        GroupPermissionsService permsService = mock(GroupPermissionsService.class);
        moderatedInvites.setGroupBanRepository(banRepo);
        moderatedInvites.setGroupJoinRequestRepository(joinReqRepo);
        moderatedInvites.setGroupPermissionsService(permsService);

        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID bannedUserId = UUID.randomUUID();
        UUID applicantId = UUID.randomUUID();
        GroupEntity group = group(groupId, ownerId, "Moderated", null);

        InviteEntity linkInvite = new InviteEntity(
                groupId, ownerId, null, null, "join-link", InviteStatus.PENDING, FIXED_NOW.plusSeconds(3600));
        linkInvite.setId(UUID.randomUUID());

        when(inviteRepository.findByToken("join-link")).thenReturn(Optional.of(linkInvite));
        when(groupRepository.findById(groupId)).thenReturn(Optional.of(group));
        when(rulesService.getEffectiveJoinRules(any(), any()))
                .thenReturn(new RulesService.GroupJoinRules(100, Duration.ZERO, 20));
        when(groupMemberRepository.countByGroupId(groupId)).thenReturn(1L);
        when(groupMemberRepository.countByUserId(any())).thenReturn(0L);

        when(banRepo.existsByGroupIdAndUserId(groupId, bannedUserId)).thenReturn(true);
        assertThatThrownBy(() -> moderatedInvites.acceptInvite("join-link", bannedUserId, null, null))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.PERMISSION_DENIED);

        when(banRepo.existsByGroupIdAndUserId(groupId, applicantId)).thenReturn(false);
        when(permsService.getPermissionsInternal(groupId)).thenReturn(new GroupPermissionsDto(
                groupId, GroupAccessMode.OWNER_ONLY, GroupAccessMode.OWNER_ONLY, GroupAccessMode.OWNER_ONLY,
                true, true, true, true, true, false, 0));
        when(joinReqRepo.findByGroupIdAndUserIdAndStatus(groupId, applicantId, GroupJoinRequestStatus.PENDING))
                .thenReturn(Optional.empty());
        when(joinReqRepo.save(any(GroupJoinRequestEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        InviteResponse response = moderatedInvites.acceptInvite("join-link", applicantId, null, null);
        assertThat(response.pendingApproval()).isTrue();
        verify(joinReqRepo).save(any(GroupJoinRequestEntity.class));
        verify(groupMemberRepository, never()).save(any(GroupMemberEntity.class));
    }

    private static GroupEntity group(UUID id, UUID ownerId, String name, String description) {
        GroupEntity group = new GroupEntity(name, ownerId, description, Map.of());
        group.setId(id);
        return group;
    }
}
