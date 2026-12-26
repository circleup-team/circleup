package com.circleup.call.grpc.client;

import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.proto.chat.v1.ChatServiceGrpc;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Connects to Chat Service over mutual TLS, on the channel factory (and {@code call-service}
 * certificate) of {@link GroupServiceClientConfig}. It is off when that is off (tests without
 * certificates) or when {@code circleup.call.chat-service.enabled=false}; calls then post nothing
 * to the chat.
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(ChatServiceClientProperties.class)
@ConditionalOnExpression("${circleup.call.group-service.enabled:true} and ${circleup.call.chat-service.enabled:true}")
public class ChatServiceClientConfig {

    @Bean
    public ChatServiceClient chatServiceClient(
            MtlsChannelFactory channelFactory,
            ChatServiceClientProperties properties
    ) {
        return new ChatServiceClient(
                ChatServiceGrpc.newBlockingStub(channelFactory.createChannel(properties.host(), properties.port())),
                properties.deadline());
    }
}
