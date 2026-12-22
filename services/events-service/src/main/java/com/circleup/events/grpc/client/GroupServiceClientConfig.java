package com.circleup.events.grpc.client;

import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.proto.group.GroupServiceGrpc;
import java.nio.file.Path;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Connects to Group Service over mutual TLS with the {@code events-service} certificate. There is no
 * plaintext fallback: tests without certificates set {@code circleup.events.group-service.enabled=false}
 * and supply their own {@link GroupServiceClient}.
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(GroupServiceClientProperties.class)
@ConditionalOnProperty(prefix = "circleup.events.group-service", name = "enabled", havingValue = "true",
        matchIfMissing = true)
public class GroupServiceClientConfig {

    public static final String SERVICE_NAME = "events-service";

    /** Closing it shuts down every channel it opened. */
    @Bean(destroyMethod = "close")
    public MtlsChannelFactory grpcClientChannelFactory(@Value("${circleup.certs.dir}") String certsDir) {
        return MtlsChannelFactory.fromServiceDirectory(Path.of(certsDir.trim()), SERVICE_NAME);
    }

    @Bean
    public GroupServiceClient groupServiceClient(
            MtlsChannelFactory channelFactory,
            GroupServiceClientProperties properties
    ) {
        return new GroupServiceClient(
                GroupServiceGrpc.newBlockingStub(channelFactory.createChannel(properties.host(), properties.port())),
                properties.deadline());
    }
}
