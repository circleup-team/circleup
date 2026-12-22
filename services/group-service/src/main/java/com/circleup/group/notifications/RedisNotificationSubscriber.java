package com.circleup.group.notifications;

import java.nio.charset.StandardCharsets;
import java.util.Objects;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.connection.Message;
import org.springframework.data.redis.connection.MessageListener;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * Listens to Redis Pub/Sub notification events and fans them out to active WebSocket sessions
 * owned by the target user on this service instance.
 */
@Component
public class RedisNotificationSubscriber implements MessageListener {

    private static final Logger log = LoggerFactory.getLogger(RedisNotificationSubscriber.class);

    private final NotificationWebSocketSessionRegistry sessionRegistry;
    private final ObjectMapper objectMapper;

    @Autowired
    public RedisNotificationSubscriber(NotificationWebSocketSessionRegistry sessionRegistry) {
        this(sessionRegistry, JsonMapper.builder().build());
    }

    RedisNotificationSubscriber(
            NotificationWebSocketSessionRegistry sessionRegistry,
            ObjectMapper objectMapper
    ) {
        this.sessionRegistry = Objects.requireNonNull(sessionRegistry, "sessionRegistry must not be null");
        this.objectMapper = Objects.requireNonNull(objectMapper, "objectMapper must not be null");
    }

    @Override
    public void onMessage(Message message, byte[] pattern) {
        if (message == null || message.getBody() == null || message.getBody().length == 0) {
            return;
        }
        String rawPayload = new String(message.getBody(), StandardCharsets.UTF_8);
        try {
            NotificationResponse notification = objectMapper.readValue(rawPayload, NotificationResponse.class);
            if (notification == null || notification.userId() == null) {
                log.warn("Ignoring notification pub/sub payload without userId");
                return;
            }
            sessionRegistry.sendToUser(notification.userId(), notification);
        } catch (JacksonException ex) {
            log.warn("Failed to deserialize notification pub/sub payload", ex);
        }
    }
}
