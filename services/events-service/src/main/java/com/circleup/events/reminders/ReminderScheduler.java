package com.circleup.events.reminders;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;

/**
 * Runs {@link ReminderDispatcher}: sends due reminders every {@code circleup.events.reminders.interval},
 * and rebuilds the Redis schedule at startup and every {@code resync-interval}. Tests that want to
 * choose the moment set {@code circleup.events.reminders.enabled=false} and call the dispatcher.
 */
@Configuration(proxyBeanMethods = false)
@EnableScheduling
@ConditionalOnProperty(prefix = "circleup.events.reminders", name = "enabled", havingValue = "true",
        matchIfMissing = true)
public class ReminderScheduler {

    private static final Logger log = LoggerFactory.getLogger(ReminderScheduler.class);

    private final ReminderDispatcher dispatcher;

    public ReminderScheduler(ReminderDispatcher dispatcher) {
        this.dispatcher = dispatcher;
    }

    @Scheduled(initialDelayString = "${circleup.events.reminders.interval:PT30S}",
            fixedDelayString = "${circleup.events.reminders.interval:PT30S}")
    public void sendDueReminders() {
        try {
            dispatcher.sendDueReminders();
        } catch (RuntimeException ex) {
            // Redis down, for example. The next run tries again.
            log.error("Reminder run failed", ex);
        }
    }

    @Scheduled(fixedDelayString = "${circleup.events.reminders.resync-interval:PT10M}")
    public void resync() {
        try {
            dispatcher.resync();
        } catch (RuntimeException ex) {
            log.error("Reminder resync failed", ex);
        }
    }
}
