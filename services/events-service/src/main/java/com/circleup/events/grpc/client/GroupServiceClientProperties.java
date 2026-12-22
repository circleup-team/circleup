package com.circleup.events.grpc.client;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Where Group Service's gRPC server is ({@code circleup.events.group-service.*}).
 *
 * @param enabled  false only in tests that supply their own {@link GroupServiceClient}
 * @param deadline limit for each call to Group Service
 */
@ConfigurationProperties(prefix = "circleup.events.group-service")
public record GroupServiceClientProperties(
        Boolean enabled,
        String host,
        Integer port,
        Duration deadline
) {

    public static final int DEFAULT_PORT = 9087;

    public GroupServiceClientProperties {
        enabled = enabled == null ? Boolean.TRUE : enabled;
        host = (host == null || host.isBlank()) ? "localhost" : host.trim();
        port = port == null ? DEFAULT_PORT : port;
        if (port < 1 || port > 65535) {
            throw new IllegalArgumentException("circleup.events.group-service.port must be between 1 and 65535");
        }
        deadline = deadline == null ? Duration.ofSeconds(2) : deadline;
        if (deadline.isZero() || deadline.isNegative()) {
            throw new IllegalArgumentException("circleup.events.group-service.deadline must be positive");
        }
    }
}
