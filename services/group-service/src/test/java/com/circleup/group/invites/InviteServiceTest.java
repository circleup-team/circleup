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
    void createEmailAndPhoneInvitesByAdminNormalizeContactsAndRespectExpiry() {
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

        InviteResponse emailInvite = inviteService.createInvite(
                groupId,
                new CreateInviteRequest(InviteChannel.EMAIL, "  Alice.Example@Example.COM ", inviteeId, null, 24),
                adminId
        );
        assertThat(emailInvite.channel()).isEqualTo(InviteChannel.EMAIL);
        assertThat(emailInvite.inviteeContact()).isEqualTo("alice.example@example.com");
        assertThat(emailInvite.inviteeUserId()).isEqualTo(inviteeId);
        assertThat(emailInvite.expiresAt()).isEqualTo(FIXED_NOW.plus(24, ChronoUnit.HOURS));

        Instant explicitExpiry = FIXED_NOW.plus(48, ChronoUnit.HOURS);
        InviteResponse phoneInvite = inviteService.createInvite(
                groupId,
                new CreateInviteRequest(InviteChannel.PHONE, "+1 (415) 555-2671", null, explicitExpiry, null),
                adminId
        );
        assertThat(phoneInvite.channel()).isEqualTo(InviteChannel.PHONE);
        assertThat(phoneInvite.inviteeContact()).isEqualTo("+14155552671");
        assertThat(phoneInvite.expiresAt()).isEqualTo(explicitExpiry);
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

    private static GroupEntity group(UUID id, UUID ownerId, String name, String description) {
        GroupEntity group = new GroupEntity(name, ownerId, description, Map.of());
        group.setId(id);
        return group;
    }
}
