package com.circleup.group.notifications;

/**
 * Response payload containing the current user's unread notification count.
 */
public record UnreadCountResponse(long unreadCount) {
}
