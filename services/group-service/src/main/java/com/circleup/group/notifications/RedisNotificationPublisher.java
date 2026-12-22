package com.circleup.group.notifications;

import java.util.Objects;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * Publishes {@link NotificationResponse} events to the configured Redis Pub/Sub channel.
 */
@Component
public class RedisNotificationPublisher implements NotificationEventPublisher {

    public static final String DEFAULT_CHANNEL = "circleup:notifications";

    private static final Logger log = LoggerFactory.getLogger(RedisNotificationPublisher.class);

    private final StringRedisTemplate redisTemplate;
    private final ObjectMapper objectMapper;
    private final String channel;

    @Autowired
    public RedisNotificationPublisher(
            StringRedisTemplate redisTemplate,
            @Value("${circleup.notifications.redis-channel:" + DEFAULT_CHANNEL + "}") String channel
    ) {
        this(redisTemplate, JsonMapper.builder().build(), channel);
    }

    RedisNotificationPublisher(
            StringRedisTemplate redisTemplate,
            ObjectMapper objectMapper,
            String channel
    ) {
        this.redisTemplate = Objects.requireNonNull(redisTemplate, "redisTemplate must not be null");
        this.objectMapper = Objects.requireNonNull(objectMapper, "objectMapper must not be null");
        if (channel == null || channel.isBlank()) {
            throw new IllegalArgumentException("channel must not be blank");
        }
        this.channel = channel.trim();
    }

    @Override
    public void publish(NotificationResponse notification) {
        Objects.requireNonNull(notification, "notification must not be null");
        try {
            String payload = objectMapper.writeValueAsString(notification);
            redisTemplate.convertAndSend(channel, payload);
        } catch (JacksonException | DataAccessException ex) {
            log.warn(
                    "Failed to publish notification id={} for userId={} on channel={}",
                    notification.id(),
                    notification.userId(),
                    channel,
                    ex
            );
        }
    }

    public String getChannel() {
        return channel;
    }
}
