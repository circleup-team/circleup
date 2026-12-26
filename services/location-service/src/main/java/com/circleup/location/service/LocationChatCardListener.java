package com.circleup.location.service;

import com.circleup.location.grpc.client.ChatClient;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * Best-effort chat card publisher: runs only after the share/pin transaction commits so no DB lock
 * is held across the RPC, and never fails the share if chat is unavailable or disabled.
 */
@Component
public class LocationChatCardListener {
    private static final Logger log = LoggerFactory.getLogger(LocationChatCardListener.class);

    private final ChatClient chat;

    public LocationChatCardListener(ChatClient chat) {
        this.chat = chat;
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void onLocationShared(LocationShared shared) {
        try {
            chat.postLocationCard(shared);
        } catch (RuntimeException ex) {
            log.warn("Could not post location card for share {} in group {} ({})",
                    shared.shareId(), shared.groupId(), ex.getClass().getSimpleName());
        }
    }
}

