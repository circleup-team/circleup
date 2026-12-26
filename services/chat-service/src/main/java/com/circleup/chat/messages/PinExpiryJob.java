package com.circleup.chat.messages;

import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Unpins messages whose time is over. Safe on several instances: each pin is ended by one of them. */
@Component
public class PinExpiryJob {

    private final MessageService messageService;

    public PinExpiryJob(MessageService messageService) {
        this.messageService = messageService;
    }

    @Scheduled(fixedDelayString = "${circleup.chat.pins.expiry-interval:PT15S}",
            initialDelayString = "${circleup.chat.pins.expiry-interval:PT15S}")
    public void run() {
        messageService.expirePins();
    }
}
