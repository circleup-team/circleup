package com.circleup.group.friends;

/** Who may message and who may call a user. In a change, null leaves that one as it is. */
public record PrivacySettings(ContactPolicy dmPolicy, ContactPolicy callPolicy) {

    public static final PrivacySettings DEFAULTS =
            new PrivacySettings(ContactPolicy.FRIENDS_AND_GROUPS, ContactPolicy.FRIENDS_AND_GROUPS);
}
