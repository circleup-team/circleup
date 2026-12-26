package com.circleup.call.grpc.client;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Where Chat Service's gRPC server is ({@code circleup.call.chat-service.*}).
 *
 * @param enabled  false to post no call lines into group chats
 * @param deadline limit for each call to Chat Service
 */
@ConfigurationProperties(prefix = "circleup.call.chat-service")
public record ChatServiceClientProperties(
        Boolean enabled,
        String host,
        Integer port,
        Duration deadline
) {

    public static final int DEFAULT_PORT = 9088;

    public ChatServiceClientProperties {
        enabled = enabled == null ? Boolean.TRUE : enabled;
        host = (host == null || host.isBlank()) ? "localhost" : host.trim();
        port = port == null ? DEFAULT_PORT : port;
        if (port < 1 || port > 65535) {
            throw new IllegalArgumentException("circleup.call.chat-service.port must be between 1 and 65535");
        }
        deadline = deadline == null ? Duration.ofSeconds(1) : deadline;
        if (deadline.isZero() || deadline.isNegative()) {
            throw new IllegalArgumentException("circleup.call.chat-service.deadline must be positive");
        }
    }
}
