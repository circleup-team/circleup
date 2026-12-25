package com.circleup.call.calls;

import com.circleup.call.grpc.client.ChatServiceClient;
import io.grpc.StatusRuntimeException;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Posts a SYSTEM line into the group's chat when a call starts or ends ("Video call started"),
 * through Chat Service's PostSystemMessage (D-20). Best effort: a call never fails because the chat
 * could not be told.
 */
@Component
public class CallChatAnnouncer {

    /** Posts nothing; for tests and when Chat Service is not configured. */
    public static final CallChatAnnouncer NOOP = new CallChatAnnouncer((ChatServiceClient) null);

    private static final Logger log = LoggerFactory.getLogger(CallChatAnnouncer.class);

    private final ChatServiceClient chat;

    @Autowired
    public CallChatAnnouncer(ObjectProvider<ChatServiceClient> chat) {
        this(chat.getIfAvailable());
    }

    /** @param chat null to post nothing */
    public CallChatAnnouncer(ChatServiceClient chat) {
        this.chat = chat;
    }

    public void callStarted(CallEntity call) {
        post(call, call.getType() == CallType.VIDEO ? "Video call started" : "Audio call started");
    }

    public void callEnded(CallEntity call) {
        post(call, CallEndAnnouncer.message(call));
    }

    private void post(CallEntity call, String body) {
        if (chat == null) {
            return;
        }
        UUID conversationId = call.isDirect() ? call.getConversationId() : call.getGroupId();
        if (conversationId == null) {
            return;
        }
        try {
            chat.postSystemMessage(conversationId, body);
        } catch (StatusRuntimeException ex) {
            log.warn("Could not post \"{}\" to conversation {} for call {}", body, conversationId, call.getId(), ex);
        }
    }
}
