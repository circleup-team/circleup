package com.circleup.group.friends;

import java.util.UUID;

/** Exactly one is set: an address or number to look up, or a person the user already sees, e.g. in a group. */
public record SendFriendRequest(String email, String phone, UUID userId) {
}
