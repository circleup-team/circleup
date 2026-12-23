package com.circleup.group.cleanup;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Configuration properties for Group Service downstream mTLS cleanup gRPC peers (Location, Media,
 * and Events).
 */
@ConfigurationProperties(prefix = "circleup.cleanup")
public record GroupCleanupProperties(
        Boolean enabled,
        Duration deadline,
        Endpoint location,
        Endpoint media,
        Endpoint events
) {

    public static final Duration DEFAULT_DEADLINE = Duration.ofSeconds(5);
    public static final Endpoint DEFAULT_LOCATION = new Endpoint("location-service", 9085);
    public static final Endpoint DEFAULT_MEDIA = new Endpoint("media-service", 9083);
    public static final Endpoint DEFAULT_EVENTS = new Endpoint("events-service", 9084);

    public GroupCleanupProperties {
        enabled = enabled == null ? Boolean.TRUE : enabled;
        deadline = deadline == null ? DEFAULT_DEADLINE : deadline;
        if (deadline.isZero() || deadline.isNegative()) {
            throw new IllegalArgumentException("circleup.cleanup.deadline must be positive");
        }
        location = location == null ? DEFAULT_LOCATION : location;
        media = media == null ? DEFAULT_MEDIA : media;
        events = events == null ? DEFAULT_EVENTS : events;
    }

    public boolean isEnabled() {
        return Boolean.TRUE.equals(enabled);
    }

    public record Endpoint(String host, Integer port) {

        public Endpoint {
            if (host == null || host.isBlank()) {
                throw new IllegalArgumentException("cleanup endpoint host must not be blank");
            }
            host = host.trim();
            if (port == null || port < 1 || port > 65535) {
                throw new IllegalArgumentException("cleanup endpoint port must be between 1 and 65535");
            }
        }
    }
}
