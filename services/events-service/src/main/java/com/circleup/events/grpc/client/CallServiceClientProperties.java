package com.circleup.events.grpc.client;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Where Call Service's gRPC server is ({@code circleup.events.call-service.*}).
 *
 * @param enabled  false only in tests that supply their own {@link CallServiceClient}
 * @param deadline limit for each call to Call Service. StartCall waits on Group Service and LiveKit,
 *                 so it is longer than the Group Service one
 */
@ConfigurationProperties(prefix = "circleup.events.call-service")
public record CallServiceClientProperties(
        Boolean enabled,
        String host,
        Integer port,
        Duration deadline
) {

    public static final int DEFAULT_PORT = 9082;

    public CallServiceClientProperties {
        enabled = enabled == null ? Boolean.TRUE : enabled;
        host = (host == null || host.isBlank()) ? "localhost" : host.trim();
        port = port == null ? DEFAULT_PORT : port;
        if (port < 1 || port > 65535) {
            throw new IllegalArgumentException("circleup.events.call-service.port must be between 1 and 65535");
        }
        deadline = deadline == null ? Duration.ofSeconds(10) : deadline;
        if (deadline.isZero() || deadline.isNegative()) {
            throw new IllegalArgumentException("circleup.events.call-service.deadline must be positive");
        }
    }
}
