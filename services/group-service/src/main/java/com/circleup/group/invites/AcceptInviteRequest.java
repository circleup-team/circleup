package com.circleup.group.invites;

import java.time.Instant;

/**
 * Optional request body when accepting a group invite.
 *
 * <p>{@code userAccountCreatedAt} is accepted only for backwards compatibility with older callers
 * and smoke scripts; the server always reads the authoritative creation timestamp from Auth Service.
 */
public record AcceptInviteRequest(Instant userAccountCreatedAt) {
}
