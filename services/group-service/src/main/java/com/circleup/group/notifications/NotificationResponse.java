package com.circleup.group.notifications;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;

/**
 * API and WebSocket payload representing a persisted user notification.
 */
public record NotificationResponse(
        UUID id,
        UUID userId,
        UUID groupId,
        String notificationType,
        String title,
        String message,
        Map<String, Object> data,
        boolean read,
        Instant createdAt
) {

    public static NotificationResponse from(NotificationEntity entity) {
        return new NotificationResponse(
                entity.getId(),
                entity.getUserId(),
                entity.getGroupId(),
                entity.getNotificationType(),
                entity.getTitle(),
                entity.getMessage(),
                entity.getData() == null ? Map.of() : Map.copyOf(entity.getData()),
                entity.isRead(),
                entity.getCreatedAt()
        );
    }
}
