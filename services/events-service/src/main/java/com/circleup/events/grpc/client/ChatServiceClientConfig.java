package com.circleup.events.grpc.client;

import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.proto.chat.v1.ChatServiceGrpc;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Connects to Chat Service over mutual TLS with the {@code events-service} certificate
 * ({@link GrpcClientChannelConfig}). Off when Group Service is off (tests without certificates).
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(ChatServiceClientProperties.class)
@ConditionalOnExpression("${circleup.events.group-service.enabled:true} and ${circleup.events.chat-service.enabled:true}")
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
