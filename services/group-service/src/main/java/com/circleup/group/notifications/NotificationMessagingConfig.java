package com.circleup.group.notifications;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.listener.ChannelTopic;
import org.springframework.data.redis.listener.RedisMessageListenerContainer;

/**
 * Configures Redis Pub/Sub subscription for real-time notification fan-out across instances.
 */
@Configuration
public class NotificationMessagingConfig {

    @Bean
    public ChannelTopic notificationPubSubTopic(
            @Value("${circleup.notifications.redis-channel:" + RedisNotificationPublisher.DEFAULT_CHANNEL + "}")
            String channel
    ) {
        return new ChannelTopic(channel.trim());
    }

    @Bean
    public RedisMessageListenerContainer notificationRedisMessageListenerContainer(
            RedisConnectionFactory connectionFactory,
            RedisNotificationSubscriber subscriber,
            ChannelTopic notificationPubSubTopic
    ) {
        RedisMessageListenerContainer container = new RedisMessageListenerContainer();
        container.setConnectionFactory(connectionFactory);
        container.addMessageListener(subscriber, notificationPubSubTopic);
        return container;
    }
}
