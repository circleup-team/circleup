package com.circleup.group.notifications;

/**
 * Response payload reporting how many notifications were marked as read.
 */
public record MarkAllReadResponse(int updatedCount) {
}
