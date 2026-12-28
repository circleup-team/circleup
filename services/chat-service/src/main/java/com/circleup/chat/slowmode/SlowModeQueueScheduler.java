package com.circleup.chat.slowmode;

import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Releases due stacked slow-mode messages one by one as each cooldown slot expires (#13).
 */
@Component
public class SlowModeQueueScheduler {

    private final SlowModeQueueService slowModeQueueService;

    public SlowModeQueueScheduler(SlowModeQueueService slowModeQueueService) {
        this.slowModeQueueService = slowModeQueueService;
    }

    @Scheduled(fixedDelayString = "${circleup.chat.slowmode.poll-interval-ms:1000}")
    public void tick() {
        slowModeQueueService.processDueQueues();
    }
}
