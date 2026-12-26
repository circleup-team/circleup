package com.circleup.chat.grpc.server;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * The mTLS gRPC server of Chat Service ({@code circleup.grpc.*}).
 *
 * @param port            9088 by default; 0 picks a free port (tests)
 * @param enabled         tests without certificates turn the server off
 * @param shutdownTimeout how long running requests may take to finish when the service stops
 */
@ConfigurationProperties(prefix = "circleup.grpc")
public record ChatGrpcProperties(
        Integer port,
        Boolean enabled,
        Duration shutdownTimeout
) {

    public static final int DEFAULT_PORT = 9088;

    public ChatGrpcProperties {
        port = port == null ? DEFAULT_PORT : port;
        if (port < 0 || port > 65535) {
            throw new IllegalArgumentException("circleup.grpc.port must be between 0 and 65535, got: " + port);
        }
        enabled = enabled == null || enabled;
        shutdownTimeout = shutdownTimeout == null ? Duration.ofSeconds(10) : shutdownTimeout;
        if (shutdownTimeout.isZero() || shutdownTimeout.isNegative()) {
            throw new IllegalArgumentException("circleup.grpc.shutdown-timeout must be positive");
        }
    }
}
