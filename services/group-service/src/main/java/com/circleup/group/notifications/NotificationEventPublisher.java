package com.circleup.group.notifications;

/**
 * Publishes persisted notification events for asynchronous real-time delivery.
 */
@FunctionalInterface
public interface NotificationEventPublisher {

    void publish(NotificationResponse notification);
}
