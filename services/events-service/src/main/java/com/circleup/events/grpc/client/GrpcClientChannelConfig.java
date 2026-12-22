package com.circleup.events.grpc.client;

import com.circleup.common.grpc.MtlsChannelFactory;
import java.nio.file.Path;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * The mTLS channels to Group Service and Call Service, with the {@code events-service} certificate.
 * Only made when at least one of those clients is on: tests without certificates turn both off.
 */
@Configuration(proxyBeanMethods = false)
@ConditionalOnExpression("${circleup.events.group-service.enabled:true} or ${circleup.events.call-service.enabled:true}")
public class GrpcClientChannelConfig {

    public static final String SERVICE_NAME = "events-service";

    /** Closing it shuts down every channel it opened. */
    @Bean(destroyMethod = "close")
    public MtlsChannelFactory grpcClientChannelFactory(@Value("${circleup.certs.dir}") String certsDir) {
        return MtlsChannelFactory.fromServiceDirectory(Path.of(certsDir.trim()), SERVICE_NAME);
    }
}
