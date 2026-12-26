package com.circleup.group.invites;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.group.blocks.UserBlockRepository;
import com.circleup.group.group.GroupEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.group.UserContactLookup;
import com.circleup.group.notifications.NotificationService;
import com.circleup.group.rules.RulesService;
import io.grpc.StatusRuntimeException;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

/** Email and phone invites reach the account that uses the address or number. */
class InviteeContactsTest {

    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID OWNER = UUID.randomUUID();
    private static final UUID RAVI = UUID.randomUUID();

    private final InviteRepository invites = mock(InviteRepository.class);
    private final GroupRepository groups = mock(GroupRepository.class);
    private final GroupMemberRepository members = mock(GroupMemberRepository.class);
    private final UserContactLookup accounts = mock(UserContactLookup.class);
    private final UserBlockRepository blocks = mock(UserBlockRepository.class);
    private final NotificationService notifications = mock(NotificationService.class);
    private final InviteService service =
            new InviteService(invites, groups, members, mock(RulesService.class));

    @BeforeEach
    void setUp() {
        service.setInviteeContacts(new InviteeContacts(accounts, blocks, notifications));
        GroupEntity group = new GroupEntity("Goa trip", OWNER, null, Map.of());
        group.setId(GROUP);
        when(groups.findById(GROUP)).thenReturn(Optional.of(group));
        when(invites.save(any())).thenAnswer(call -> call.getArgument(0));
        when(accounts.findByEmail(anyString())).thenReturn(Optional.empty());
        when(accounts.findByPhone(anyString())).thenReturn(Optional.empty());
    }

    @Test
    void theAccountWithThatEmailGetsTheInviteAndANotification() {
        when(accounts.findByEmail("ravi@example.com")).thenReturn(Optional.of(RAVI));

        InviteResponse invite = service.createInvite(GROUP, email(" Ravi@Example.com "), OWNER);

        assertThat(storedInvitee()).isEqualTo(RAVI);
        assertThat(invite.inviteeUserId()).as("the inviter does not learn that the account exists").isNull();
        verify(notifications).notifyUsers(List.of(RAVI), "Group invite", "You are invited to join \"Goa trip\".",
                "GROUP_INVITE", Map.of("inviteToken", invite.token(), "groupId", GROUP.toString()));
    }

    @Test
    void aPhoneNumberIsLookedUpWithoutItsSpaces() {
        when(accounts.findByPhone("+919876543210")).thenReturn(Optional.of(RAVI));
        CreateInviteRequest phone = new CreateInviteRequest(InviteChannel.PHONE, "+91 98765-43210", null, null, null);

        service.createInvite(GROUP, phone, OWNER);
        assertThat(storedInvitee()).isEqualTo(RAVI);
    }

    @Test
    void withoutAnAccountOrWhenTheyBlockedTheInviterItIsOnlyALink() {
        service.createInvite(GROUP, email("new@example.com"), OWNER);
        assertThat(storedInvitee()).isNull();

        when(accounts.findByEmail("ravi@example.com")).thenReturn(Optional.of(RAVI));
        when(blocks.existsByIdBlockerIdAndIdBlockedId(RAVI, OWNER)).thenReturn(true);
        service.createInvite(GROUP, email("ravi@example.com"), OWNER);
        assertThat(storedInvitee()).isNull();
        verifyNoInteractions(notifications);
    }

    @Test
    void aFailedNotificationDoesNotLoseTheInvite() {
        when(accounts.findByEmail("ravi@example.com")).thenReturn(Optional.of(RAVI));
        when(notifications.notifyUsers(any(), any(), any(), eq("GROUP_INVITE"), any()))
                .thenThrow(new IllegalStateException("redis is down"));

        service.createInvite(GROUP, email("ravi@example.com"), OWNER);
        assertThat(storedInvitee()).isEqualTo(RAVI);
    }

    @Test
    void membersAreRefusedAndOutsidersCannotLookAccountsUp() {
        when(accounts.findByEmail("ravi@example.com")).thenReturn(Optional.of(RAVI));
        when(members.existsByGroupIdAndUserId(GROUP, RAVI)).thenReturn(true);
        assertThatThrownBy(() -> service.createInvite(GROUP, email("ravi@example.com"), OWNER))
                .isInstanceOf(StatusRuntimeException.class).hasMessageContaining("already a member");
        verify(invites, never()).save(any());

        assertThatThrownBy(() -> service.createInvite(GROUP, email("someone@example.com"), UUID.randomUUID()))
                .isInstanceOf(StatusRuntimeException.class).hasMessageContaining("owner or admin");
        verify(accounts, never()).findByEmail("someone@example.com");
    }

    private UUID storedInvitee() {
        ArgumentCaptor<InviteEntity> saved = ArgumentCaptor.forClass(InviteEntity.class);
        verify(invites, atLeastOnce()).save(saved.capture());
        return saved.getValue().getInviteeUserId();
    }

    private static CreateInviteRequest email(String address) {
        return new CreateInviteRequest(InviteChannel.EMAIL, address, null, null, null);
    }
}
