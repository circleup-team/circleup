package com.circleup.group.invites;

/**
 * Lifecycle statuses stored in {@code invites.status} matching {@code chk_invites_status} in
 * {@code V1__init_group_schema.sql}.
 */
public enum InviteStatus {
    PENDING,
    ACCEPTED,
    DECLINED,
    REVOKED,
    EXPIRED
}
