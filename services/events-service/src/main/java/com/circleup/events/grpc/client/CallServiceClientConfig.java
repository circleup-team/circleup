package com.circleup.events.grpc.client;

import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.proto.call.v1.CallServiceGrpc;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Connects to Call Service over mutual TLS with the {@code events-service} certificate. There is no
 * plaintext fallback: tests without certificates set {@code circleup.events.call-service.enabled=false}
 * and supply their own {@link CallServiceClient}.
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(CallServiceClientProperties.class)
@ConditionalOnProperty(prefix = "circleup.events.call-service", name = "enabled", havingValue = "true",
        matchIfMissing = true)
public class CallServiceClientConfig {

    @Bean
    public CallServiceClient callServiceClient(
            MtlsChannelFactory channelFactory,
            CallServiceClientProperties properties
    ) {
        return new CallServiceClient(
                CallServiceGrpc.newBlockingStub(channelFactory.createChannel(properties.host(), properties.port())),
                properties.deadline());
    }
}
