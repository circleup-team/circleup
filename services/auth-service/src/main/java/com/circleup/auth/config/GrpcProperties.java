package com.circleup.auth.config;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Configuration properties governing the Auth Service mTLS gRPC server lifecycle.
 */
@ConfigurationProperties(prefix = "circleup.grpc")
public record GrpcProperties(
        Integer port,
        Boolean enabled,
        Duration shutdownTimeout
) {

    public static final int DEFAULT_PORT = 9081;
    public static final Duration DEFAULT_SHUTDOWN_TIMEOUT = Duration.ofSeconds(10);

    public GrpcProperties {
        port = port == null ? DEFAULT_PORT : port;
        if (port < 0 || port > 65535) {
            throw new IllegalArgumentException("circleup.grpc.port must be between 0 and 65535, got: " + port);
        }
        enabled = enabled == null ? Boolean.TRUE : enabled;
        shutdownTimeout = shutdownTimeout == null ? DEFAULT_SHUTDOWN_TIMEOUT : shutdownTimeout;
        if (shutdownTimeout.isZero() || shutdownTimeout.isNegative()) {
            throw new IllegalArgumentException("circleup.grpc.shutdown-timeout must be positive");
        }
    }

    public int resolvedPort() {
        return port;
    }

    public boolean isEnabled() {
        return Boolean.TRUE.equals(enabled);
    }
}

