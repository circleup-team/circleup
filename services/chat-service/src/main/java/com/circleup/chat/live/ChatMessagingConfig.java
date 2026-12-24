package com.circleup.chat.live;

import java.nio.charset.StandardCharsets;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.connection.MessageListener;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.listener.ChannelTopic;
import org.springframework.data.redis.listener.RedisMessageListenerContainer;
import tools.jackson.databind.ObjectMapper;

/**
 * Listens to {@code circleup:chat} and hands each event to the WebSockets on this instance.
 */
@Configuration(proxyBeanMethods = false)
public class ChatMessagingConfig {

    private static final Logger log = LoggerFactory.getLogger(ChatMessagingConfig.class);

    @Bean
    public RedisMessageListenerContainer chatRedisListenerContainer(
            RedisConnectionFactory connectionFactory,
            ChatSessionRegistry sessions,
            ObjectMapper json,
            @Value("${circleup.chat.redis-channel:" + ChatEventPublisher.DEFAULT_CHANNEL + "}") String channel
    ) {
        MessageListener listener = (message, pattern) -> {
            String payload = new String(message.getBody(), StandardCharsets.UTF_8);
            ChatEvent event;
            try {
                event = json.readValue(payload, ChatEvent.class);
            } catch (RuntimeException ex) {
                log.warn("Ignoring a chat event that is not valid JSON", ex);
                return;
            }
            if (event == null || event.groupId() == null || event.message() == null) {
                return;
            }
            sessions.deliver(event);
        };
        RedisMessageListenerContainer container = new RedisMessageListenerContainer();
        container.setConnectionFactory(connectionFactory);
        container.addMessageListener(listener, new ChannelTopic(channel.trim()));
        return container;
    }
}
