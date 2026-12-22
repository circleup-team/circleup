package com.circleup.call.autoend;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;

/**
 * Runs {@link CallAutoEndService} every {@code circleup.call.auto-end.interval}. Tests that want
 * to choose the moment set {@code circleup.call.auto-end.enabled=false} and call the service.
 */
@Configuration(proxyBeanMethods = false)
@EnableScheduling
@ConditionalOnProperty(prefix = "circleup.call.auto-end", name = "enabled", havingValue = "true",
        matchIfMissing = true)
public class CallAutoEndScheduler {

    private static final Logger log = LoggerFactory.getLogger(CallAutoEndScheduler.class);

    private final CallAutoEndService autoEnd;

    public CallAutoEndScheduler(CallAutoEndService autoEnd) {
        this.autoEnd = autoEnd;
    }

    @Scheduled(initialDelayString = "${circleup.call.auto-end.interval:PT30S}",
            fixedDelayString = "${circleup.call.auto-end.interval:PT30S}")
    public void run() {
        try {
            autoEnd.endDueCalls();
        } catch (RuntimeException ex) {
            // Database down, for example. The next run tries again.
            log.error("Auto-end run failed", ex);
        }
    }
}
