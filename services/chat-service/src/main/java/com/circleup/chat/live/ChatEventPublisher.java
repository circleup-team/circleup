package com.circleup.chat.live;

import java.util.Objects;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

/**
 * Publishes {@link ChatEvent}s on the Redis channel {@code circleup:chat}, which every Chat Service
 * instance listens to ({@link ChatMessagingConfig}), so a member gets a message live whichever
 * instance their WebSocket is on. If Redis cannot take it, the event still reaches the sockets on
 * this instance.
 */
@Component
public class ChatEventPublisher {

    public static final String DEFAULT_CHANNEL = "circleup:chat";

    private static final Logger log = LoggerFactory.getLogger(ChatEventPublisher.class);

    private final StringRedisTemplate redis;
    private final ObjectMapper json;
    private final ChatSessionRegistry sessions;
    private final String channel;

    public ChatEventPublisher(
            StringRedisTemplate redis,
            ObjectMapper json,
            ChatSessionRegistry sessions,
            @Value("${circleup.chat.redis-channel:" + DEFAULT_CHANNEL + "}") String channel
    ) {
        this.redis = redis;
        this.json = json;
        this.sessions = sessions;
        this.channel = Objects.requireNonNull(channel, "channel").trim();
    }

    public void publish(ChatEvent event) {
        try {
            redis.convertAndSend(channel, json.writeValueAsString(event));
        } catch (RuntimeException ex) {
            log.warn("Could not publish chat event {} of group {} to Redis; delivering on this instance only",
                    event.type(), event.groupId(), ex);
            sessions.deliver(event);
        }
    }
}
