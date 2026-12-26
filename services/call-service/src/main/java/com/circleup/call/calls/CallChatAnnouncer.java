package com.circleup.call.calls;

import com.circleup.call.grpc.client.ChatServiceClient;
import com.circleup.proto.chat.v1.CallOutcome;
import io.grpc.StatusRuntimeException;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Posts a SYSTEM line into the group's chat when a call starts or ends ("Video call started"),
 * through Chat Service's PostSystemMessage (D-20). Best effort: a call never fails because the chat
 * could not be told. A direct call is posted once it is over, as a message from its caller
 * (FEATURE_CALL_MESSAGES).
 */
@Component
public class CallChatAnnouncer {

    /** Posts nothing; for tests and when Chat Service is not configured. */
    public static final CallChatAnnouncer NOOP = new CallChatAnnouncer((ChatServiceClient) null);

    private static final Logger log = LoggerFactory.getLogger(CallChatAnnouncer.class);

    private final ChatServiceClient chat;
    private final CallParticipantRepository participants;

    @Autowired
    public CallChatAnnouncer(
            ObjectProvider<ChatServiceClient> chat,
            CallParticipantRepository participants,
            @Value("${FEATURE_CALL_MESSAGES:true}") boolean callMessages
    ) {
        this(chat.getIfAvailable(), callMessages ? participants : null);
    }

    /** @param chat null to post nothing */
    public CallChatAnnouncer(ChatServiceClient chat) {
        this(chat, null);
    }

    /** @param participants null to post direct calls as SYSTEM lines, not as messages of their own */
    public CallChatAnnouncer(ChatServiceClient chat, CallParticipantRepository participants) {
        this.chat = chat;
        this.participants = participants;
    }

    public void callStarted(CallEntity call) {
        if (call.isDirect()) {
            return;
        }
        post(call, call.getType() == CallType.VIDEO ? "Video call started" : "Audio call started");
    }

    public void callEnded(CallEntity call) {
        if (chat != null && participants != null && call.isDirect() && call.getTargetUserId() != null) {
            try {
                postDirectCall(call);
            } catch (StatusRuntimeException ex) {
                log.warn("Could not post direct call {}", call.getId(), ex);
            }
            return;
        }
        post(call, CallEndAnnouncer.message(call));
    }

    private void postDirectCall(CallEntity call) {
        UUID callee = call.getTargetUserId();
        Optional<Instant> answeredAt = participants.findFirstByCallIdAndUserIdOrderByJoinedAtAsc(call.getId(), callee)
                .map(CallParticipantEntity::getJoinedAt);
        CallOutcome outcome;
        String text;
        if (answeredAt.isPresent()) {
            outcome = CallOutcome.CALL_OUTCOME_ANSWERED;
            text = CallEndAnnouncer.message(call);
        } else if (call.getEndReason() == CallEndReason.NO_ANSWER) {
            outcome = CallOutcome.CALL_OUTCOME_MISSED;
            text = "Missed call";
        } else if (call.getEndReason() == CallEndReason.EVERYONE_DECLINED || callee.equals(call.getEndedBy())) {
            outcome = CallOutcome.CALL_OUTCOME_DECLINED;
            text = "Declined call";
        } else {
            outcome = CallOutcome.CALL_OUTCOME_CANCELLED;
            text = "Cancelled call";
        }
        long talked = answeredAt.map(from -> Duration.between(from, call.getEndedAt()).getSeconds()).orElse(0L);
        chat.postDirectCall(call.getId(), call.getStartedBy(), callee, call.getType() == CallType.VIDEO,
                outcome, (int) Math.max(0L, talked), text);
    }

    private void post(CallEntity call, String body) {
        if (chat == null) {
            return;
        }
        if (call.isDirect()) {
            if (call.getConversationId() != null) {
                try {
                    chat.postSystemMessage(call.getConversationId(), body);
                } catch (StatusRuntimeException ex) {
                    log.warn("Could not post \"{}\" to direct conversation {} for call {}",
                            body, call.getConversationId(), call.getId(), ex);
                }
            } else if (call.getTargetUserId() != null) {
                try {
                    chat.postDirectCallSystemMessage(call.getStartedBy(), call.getTargetUserId(), body);
                } catch (StatusRuntimeException ex) {
                    log.warn("Could not post direct call \"{}\" for call {}", body, call.getId(), ex);
                }
            }
            return;
        }
        UUID conversationId = call.getGroupId();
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
