package com.circleup.group.invites;

/**
 * Delivery channels supported when creating a group invite.
 */
public enum InviteChannel {
    LINK,
    EMAIL,
    PHONE;

    /**
     * Infers the delivery channel from {@code invites.invitee_contact} without adding a separate
     * database column beyond {@code V1__init_group_schema.sql}.
     */
    public static InviteChannel fromContact(String inviteeContact) {
        if (inviteeContact == null || inviteeContact.isBlank()) {
            return LINK;
        }
        return inviteeContact.contains("@") ? EMAIL : PHONE;
    }
}
