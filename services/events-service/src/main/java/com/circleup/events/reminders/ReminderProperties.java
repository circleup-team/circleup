package com.circleup.events.reminders;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * The reminder job ({@code circleup.events.reminders.*}).
 *
 * @param enabled        whether this instance runs the job; any number of instances may
 * @param interval       pause between two looks at the Redis schedule
 * @param resyncInterval pause between two rebuilds of the Redis schedule from the database; the
 *                       first runs at startup
 * @param batchSize      reminders read at a time, from Redis or from the database
 * @param maxLateness    a reminder that could not go out within this long of its time is dropped
 *                       instead of sent late, after an outage for example
 */
@ConfigurationProperties(prefix = "circleup.events.reminders")
public record ReminderProperties(
        Boolean enabled,
        Duration interval,
        Duration resyncInterval,
        Integer batchSize,
        Duration maxLateness
) {

    public ReminderProperties {
        enabled = enabled == null || enabled;
        interval = positive(interval, Duration.ofSeconds(30), "interval");
        resyncInterval = positive(resyncInterval, Duration.ofMinutes(10), "resync-interval");
        maxLateness = positive(maxLateness, Duration.ofMinutes(30), "max-lateness");
        batchSize = batchSize == null ? 200 : batchSize;
        if (batchSize < 1) {
            throw new IllegalArgumentException("circleup.events.reminders.batch-size must be at least 1");
        }
    }

    private static Duration positive(Duration value, Duration fallback, String name) {
        if (value == null) {
            return fallback;
        }
        if (value.isZero() || value.isNegative()) {
            throw new IllegalArgumentException("circleup.events.reminders." + name + " must be positive");
        }
        return value;
    }
}
