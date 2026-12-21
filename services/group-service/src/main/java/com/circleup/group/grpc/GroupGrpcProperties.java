package com.circleup.group.grpc;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Configuration properties governing the Group Service mTLS gRPC server on port {@code 9087}.
 */
@ConfigurationProperties(prefix = "circleup.grpc")
public record GroupGrpcProperties(
        Integer port,
        Boolean enabled,
        Duration shutdownTimeout,
        Tls tls
) {

    public static final int DEFAULT_PORT = 9087;
    public static final Duration DEFAULT_SHUTDOWN_TIMEOUT = Duration.ofSeconds(10);

    public GroupGrpcProperties {
        port = port == null ? DEFAULT_PORT : port;
        if (port < 0 || port > 65535) {
            throw new IllegalArgumentException("circleup.grpc.port must be between 0 and 65535, got: " + port);
        }
        enabled = enabled == null ? Boolean.TRUE : enabled;
        shutdownTimeout = shutdownTimeout == null ? DEFAULT_SHUTDOWN_TIMEOUT : shutdownTimeout;
        if (shutdownTimeout.isZero() || shutdownTimeout.isNegative()) {
            throw new IllegalArgumentException("circleup.grpc.shutdown-timeout must be positive");
        }
        tls = tls == null ? new Tls(null, null, null) : tls;
    }

    public int resolvedPort() {
        return port;
    }

    public boolean isEnabled() {
        return Boolean.TRUE.equals(enabled);
    }

    /**
     * Explicit certificate, private key, and CA paths configured via
     * {@code GRPC_TLS_CERT_PATH}, {@code GRPC_TLS_KEY_PATH}, and {@code GRPC_TLS_CA_PATH}.
     */
    public record Tls(String certPath, String keyPath, String caPath) {

        public boolean hasAnyPath() {
            return isNonBlank(certPath) || isNonBlank(keyPath) || isNonBlank(caPath);
        }

        public boolean hasAllPaths() {
            return isNonBlank(certPath) && isNonBlank(keyPath) && isNonBlank(caPath);
        }

        private static boolean isNonBlank(String value) {
            return value != null && !value.isBlank();
        }
    }
}
