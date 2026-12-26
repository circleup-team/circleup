package com.circleup.events.grpc.client;

import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.proto.group.GroupServiceGrpc;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Connects to Group Service over mutual TLS with the {@code events-service} certificate
 * ({@link GrpcClientChannelConfig}). There is no plaintext fallback: tests without certificates set
 * {@code circleup.events.group-service.enabled=false} and supply their own {@link GroupServiceClient}.
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(GroupServiceClientProperties.class)
@ConditionalOnProperty(prefix = "circleup.events.group-service", name = "enabled", havingValue = "true",
        matchIfMissing = true)
public class GroupServiceClientConfig {

    @Bean
    public GroupServiceClient groupServiceClient(
            MtlsChannelFactory channelFactory,
            GroupServiceClientProperties properties,
            ObjectProvider<ChatServiceClient> chat
    ) {
        GroupServiceGrpc.GroupServiceBlockingStub stub =
                GroupServiceGrpc.newBlockingStub(channelFactory.createChannel(properties.host(), properties.port()));
        ChatServiceClient chatService = chat.getIfAvailable();
        return chatService == null
                ? new GroupServiceClient(stub, properties.deadline())
                : new ConversationClient(stub, properties.deadline(), chatService);
    }
}
