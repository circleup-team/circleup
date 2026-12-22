package com.circleup.call.autoend;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * The auto-end job ({@code circleup.call.auto-end.*}).
 *
 * @param enabled     whether this instance runs the job; any number of instances may
 * @param interval    pause between two runs
 * @param ringTimeout a call nobody but the caller has joined ends after ringing this long
 * @param batchSize   calls read from the database at a time
 */
@ConfigurationProperties(prefix = "circleup.call.auto-end")
public record CallAutoEndProperties(
        Boolean enabled,
        Duration interval,
        Duration ringTimeout,
        Integer batchSize
) {

    public CallAutoEndProperties {
        enabled = enabled == null || enabled;
        interval = positive(interval, Duration.ofSeconds(30), "interval");
        ringTimeout = positive(ringTimeout, Duration.ofMinutes(1), "ring-timeout");
        batchSize = batchSize == null ? 200 : batchSize;
        if (batchSize < 1) {
            throw new IllegalArgumentException("circleup.call.auto-end.batch-size must be at least 1");
        }
    }

    private static Duration positive(Duration value, Duration fallback, String name) {
        if (value == null) {
            return fallback;
        }
        if (value.isZero() || value.isNegative()) {
            throw new IllegalArgumentException("circleup.call.auto-end." + name + " must be positive");
        }
        return value;
    }
}
