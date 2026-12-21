package com.circleup.group.invites;

import java.time.Instant;

/**
 * Optional request body when accepting a group invite.
 */
public record AcceptInviteRequest(Instant userAccountCreatedAt) {
}
