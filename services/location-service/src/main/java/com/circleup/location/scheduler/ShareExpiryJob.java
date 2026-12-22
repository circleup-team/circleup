package com.circleup.location.scheduler;

import com.circleup.location.service.ShareService;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@EnableScheduling
public class ShareExpiryJob {
    private final ShareService service;

    public ShareExpiryJob(ShareService service) { this.service = service; }

    @Scheduled(fixedRate = 30000)
    public void run() {
        while (service.expireBatch() == 100) {
            // Release locks and dispatch events between batches.
        }
    }
}
