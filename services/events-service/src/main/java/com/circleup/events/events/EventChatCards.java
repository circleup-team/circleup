package com.circleup.events.events;

import com.circleup.common.security.CurrentUser;
import com.circleup.events.grpc.client.ChatServiceClient;
import io.grpc.StatusRuntimeException;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Shows events as cards in the chat they belong to (FEATURE_EVENT_CARDS). Best effort: the event is
 * already saved, so a chat that is down or switched off is only logged.
 */
@Component
public class EventChatCards {

    /** Posts nothing. */
    public static final EventChatCards NONE = new EventChatCards(null);
    /** Chat Service takes 300 characters. */
    private static final int MAX_TITLE_LENGTH = 200;
    private static final Logger log = LoggerFactory.getLogger(EventChatCards.class);

    private final ChatServiceClient chat;

    @Autowired
    public EventChatCards(
            ObjectProvider<ChatServiceClient> chat,
            @Value("${FEATURE_EVENT_CARDS:true}") boolean enabled
    ) {
        this(enabled ? chat.getIfAvailable() : null);
    }

    /** @param chat null to post nothing */
    public EventChatCards(ChatServiceClient chat) {
        this.chat = chat;
    }

    void created(EventEntity event, CurrentUser organiser) {
        if (chat == null) {
            return;
        }
        String title = event.getTitle();
        if (title.codePointCount(0, title.length()) > MAX_TITLE_LENGTH) {
            title = title.substring(0, title.offsetByCodePoints(0, MAX_TITLE_LENGTH - 1)) + "\u2026";
        }
        try {
            chat.postEventCard(event.getGroupId(), event.getId(), "Event: " + title, organiser);
        } catch (StatusRuntimeException ex) {
            log.warn("Could not post the card of event {} to conversation {}", event.getId(), event.getGroupId(), ex);
        }
    }

    /** Whoever has the chat open loads its event cards again. */
    void changed(UUID groupId) {
        if (chat == null) {
            return;
        }
        try {
            chat.eventCardsChanged(groupId);
        } catch (StatusRuntimeException ex) {
            log.warn("Could not refresh the event cards of conversation {}", groupId, ex);
        }
    }
}
