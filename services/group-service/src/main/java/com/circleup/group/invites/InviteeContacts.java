package com.circleup.group.invites;

import com.circleup.group.blocks.UserBlockRepository;
import com.circleup.group.group.UserContactLookup;
import com.circleup.group.notifications.NotificationService;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/** Brings an email or phone invite to the account that uses that address or number. */
@Component
public class InviteeContacts {

    static final String NOTIFICATION_TYPE = "GROUP_INVITE";
    private static final Logger log = LoggerFactory.getLogger(InviteeContacts.class);

    private final UserContactLookup accounts;
    private final UserBlockRepository blocks;
    private final NotificationService notifications;

    public InviteeContacts(
            UserContactLookup accounts,
            UserBlockRepository blocks,
            NotificationService notifications
    ) {
        this.accounts = accounts;
        this.blocks = blocks;
        this.notifications = notifications;
    }

    /**
     * The invited account, or null: nobody uses the contact, or they blocked whoever invites them. The
     * inviter is not told which, and still has the link to send.
     */
    UUID find(InviteChannel channel, String contact, UUID inviterId) {
        Optional<UUID> account = channel == InviteChannel.EMAIL
                ? accounts.findByEmail(contact)
                : accounts.findByPhone(contact);
        return account.filter(id -> !blocks.existsByIdBlockerIdAndIdBlockedId(id, inviterId)).orElse(null);
    }

    /** The invite is already stored and listed for them, so a failure here is only logged. */
    void notifyInvitee(InviteResponse invite) {
        try {
            notifications.notifyUsers(
                    List.of(invite.inviteeUserId()),
                    "Group invite",
                    "You are invited to join \"" + invite.groupName() + "\".",
                    NOTIFICATION_TYPE,
                    Map.of("inviteToken", invite.token(), "groupId", invite.groupId().toString())
            );
        } catch (RuntimeException ex) {
            log.warn("Could not notify an invited user about invite {}", invite.id(), ex);
        }
    }
}
