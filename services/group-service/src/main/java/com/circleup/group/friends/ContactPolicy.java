package com.circleup.group.friends;

/** Whom somebody lets message or call them directly. A block always comes first. */
public enum ContactPolicy {
    EVERYONE,
    FRIENDS_AND_GROUPS,
    FRIENDS_ONLY;

    boolean allows(boolean friends, boolean sharesGroup) {
        return switch (this) {
            case EVERYONE -> true;
            case FRIENDS_AND_GROUPS -> friends || sharesGroup;
            case FRIENDS_ONLY -> friends;
        };
    }
}
