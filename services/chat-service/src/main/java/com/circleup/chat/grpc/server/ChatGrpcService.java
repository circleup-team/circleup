package com.circleup.chat.grpc.server;

import com.circleup.chat.direct.DirectConversation;
import com.circleup.chat.direct.DirectConversationStore;
import com.circleup.chat.exception.ChatException;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.messages.CallInfo;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.messages.MessageType;
import com.circleup.chat.messages.SendResult;
import com.circleup.chat.rules.ChatRuleService;
import com.circleup.chat.rules.EffectiveChatRules;
import com.circleup.proto.chat.v1.CallOutcome;
import com.circleup.proto.chat.v1.CardType;
import com.circleup.proto.chat.v1.CardsChangedRequest;
import com.circleup.proto.chat.v1.CardsChangedResponse;
import com.circleup.proto.chat.v1.ChatServiceGrpc;
import com.circleup.proto.chat.v1.GetDirectParticipantsRequest;
import com.circleup.proto.chat.v1.GetDirectParticipantsResponse;
import com.circleup.proto.chat.v1.GetRulesRequest;
import com.circleup.proto.chat.v1.GetRulesResponse;
import com.circleup.proto.chat.v1.IsDirectParticipantRequest;
import com.circleup.proto.chat.v1.IsDirectParticipantResponse;
import com.circleup.proto.chat.v1.PostCardMessageRequest;
import com.circleup.proto.chat.v1.PostCardMessageResponse;
import com.circleup.proto.chat.v1.PostDirectCallMessageRequest;
import com.circleup.proto.chat.v1.PostDirectCallSystemMessageRequest;
import com.circleup.proto.chat.v1.PostSystemMessageRequest;
import com.circleup.proto.chat.v1.PostSystemMessageResponse;
import io.grpc.Status;
import io.grpc.stub.StreamObserver;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * The gRPC methods of {@code chat.proto}, served over mTLS on port 9088 by
 * {@link ChatGrpcServerLifecycle}.
 */
@Service
public class ChatGrpcService extends ChatServiceGrpc.ChatServiceImplBase {

    private static final Logger log = LoggerFactory.getLogger(ChatGrpcService.class);

    private final ChatRuleService ruleService;
    private final MessageService messageService;
    private DirectConversationStore directConversations;
    private MembershipGuard membership;
    @Value("${FEATURE_DIRECT_CARDS:true}")
    private boolean directCards = true;

    @Autowired
    public ChatGrpcService(ChatRuleService ruleService, MessageService messageService) {
        this.ruleService = ruleService;
        this.messageService = messageService;
    }

    @Autowired(required = false)
    public void setDirectConversations(DirectConversationStore directConversations) {
        this.directConversations = directConversations;
    }

    @Autowired(required = false)
    public void setMembership(MembershipGuard membership) {
        this.membership = membership;
    }

    @Override
    public void getRules(GetRulesRequest request, StreamObserver<GetRulesResponse> responseObserver) {
        EffectiveChatRules rules;
        try {
            rules = ruleService.getEffectiveRules(request.getOrgId(), request.getRegion());
        } catch (RuntimeException ex) {
            log.error("Could not load chat rules", ex);
            responseObserver.onError(
                    Status.INTERNAL.withDescription("Could not load chat rules").asRuntimeException());
            return;
        }
        responseObserver.onNext(GetRulesResponse.newBuilder()
                .setChatEnabled(rules.chatEnabled())
                .setMaxMessageLength(rules.maxMessageLength())
                .setMaxMessagesPerMinute(rules.maxMessagesPerMinute())
                .setDirectMessagesEnabled(rules.directMessagesEnabled())
                .build());
        responseObserver.onCompleted();
    }

    @Override
    public void postSystemMessage(
            PostSystemMessageRequest request,
            StreamObserver<PostSystemMessageResponse> responseObserver
    ) {
        UUID groupId;
        try {
            groupId = UUID.fromString(request.getGroupId().trim());
        } catch (IllegalArgumentException ex) {
            responseObserver.onError(
                    Status.INVALID_ARGUMENT.withDescription("group_id must be a UUID").asRuntimeException());
            return;
        }
        MessageDto message;
        try {
            message = messageService.postSystemMessage(groupId, request.getBody());
        } catch (ChatException ex) {
            responseObserver.onError(Status.INVALID_ARGUMENT.withDescription(ex.getMessage()).asRuntimeException());
            return;
        } catch (RuntimeException ex) {
            log.error("Could not post a system message to group {}", groupId, ex);
            responseObserver.onError(
                    Status.INTERNAL.withDescription("Could not post the message").asRuntimeException());
            return;
        }
        responseObserver.onNext(PostSystemMessageResponse.newBuilder()
                .setMessageId(message.messageId().toString())
                .build());
        responseObserver.onCompleted();
    }

    @Override
    public void postDirectCallSystemMessage(
            PostDirectCallSystemMessageRequest request,
            StreamObserver<PostSystemMessageResponse> responseObserver
    ) {
        if (directConversations == null) {
            responseObserver.onError(
                    Status.UNAVAILABLE.withDescription("Direct conversations not enabled").asRuntimeException());
            return;
        }
        UUID userA;
        UUID userB;
        try {
            userA = uuid("user_a", request.getUserA());
            userB = uuid("user_b", request.getUserB());
        } catch (ChatException ex) {
            responseObserver.onError(Status.INVALID_ARGUMENT.withDescription(ex.getMessage()).asRuntimeException());
            return;
        }
        if (userA.equals(userB)) {
            responseObserver.onError(
                    Status.INVALID_ARGUMENT.withDescription("user_a and user_b must differ").asRuntimeException());
            return;
        }
        MessageDto message;
        try {
            DirectConversation conv = directConversations.getOrCreate(
                    userA, userB, Instant.now().truncatedTo(ChronoUnit.MICROS));
            message = messageService.postSystemMessage(conv.conversationId(), request.getBody());
        } catch (ChatException ex) {
            responseObserver.onError(status(ex.getReason()).withDescription(ex.getMessage()).asRuntimeException());
            return;
        } catch (RuntimeException ex) {
            log.error("Could not post direct call system message between {} and {}", userA, userB, ex);
            responseObserver.onError(
                    Status.INTERNAL.withDescription("Could not post the message").asRuntimeException());
            return;
        }
        responseObserver.onNext(PostSystemMessageResponse.newBuilder()
                .setMessageId(message.messageId().toString())
                .build());
        responseObserver.onCompleted();
    }

    @Override
    public void postCardMessage(
            PostCardMessageRequest request,
            StreamObserver<PostCardMessageResponse> responseObserver
    ) {
        SendResult result;
        try {
            MessageType type = messageType(request.getType());
            UUID conversationId = uuid("conversation_id", request.getConversationId());
            UUID senderId = uuid("sender_id", request.getSenderId());
            UUID referenceId = uuid("reference_id", request.getReferenceId());
            result = messageService.postCard(senderId, request.getSenderOrgId(), request.getSenderRegion(),
                    conversationId, type, referenceId, request.getPreview());
        } catch (ChatException ex) {
            responseObserver.onError(status(ex.getReason()).withDescription(ex.getMessage()).asRuntimeException());
            return;
        } catch (RuntimeException ex) {
            log.error("Could not post a {} card to conversation {}",
                    request.getType(), request.getConversationId(), ex);
            responseObserver.onError(
                    Status.INTERNAL.withDescription("Could not post the message").asRuntimeException());
            return;
        }
        responseObserver.onNext(PostCardMessageResponse.newBuilder()
                .setMessageId(result.message().messageId().toString())
                .setCreated(result.created())
                .build());
        responseObserver.onCompleted();
    }

    @Override
    public void cardsChanged(CardsChangedRequest request, StreamObserver<CardsChangedResponse> responseObserver) {
        try {
            messageService.cardsChanged(
                    uuid("conversation_id", request.getConversationId()), messageType(request.getType()));
        } catch (ChatException ex) {
            responseObserver.onError(status(ex.getReason()).withDescription(ex.getMessage()).asRuntimeException());
            return;
        } catch (RuntimeException ex) {
            log.error("Could not refresh the {} cards of conversation {}",
                    request.getType(), request.getConversationId(), ex);
            responseObserver.onError(
                    Status.INTERNAL.withDescription("Could not refresh the cards").asRuntimeException());
            return;
        }
        responseObserver.onNext(CardsChangedResponse.getDefaultInstance());
        responseObserver.onCompleted();
    }

    @Override
    public void isDirectParticipant(
            IsDirectParticipantRequest request,
            StreamObserver<IsDirectParticipantResponse> responseObserver
    ) {
        boolean participant;
        try {
            UUID conversationId = uuid("conversation_id", request.getConversationId());
            UUID userId = uuid("user_id", request.getUserId());
            participant = directConversations != null
                    && directConversations.findParticipants(conversationId)
                            .filter(pair -> pair.includes(userId))
                            .isPresent();
        } catch (ChatException ex) {
            responseObserver.onError(status(ex.getReason()).withDescription(ex.getMessage()).asRuntimeException());
            return;
        } catch (RuntimeException ex) {
            log.error("Could not look up the participants of conversation {}", request.getConversationId(), ex);
            responseObserver.onError(
                    Status.INTERNAL.withDescription("Could not look up the conversation").asRuntimeException());
            return;
        }
        responseObserver.onNext(IsDirectParticipantResponse.newBuilder().setParticipant(participant).build());
        responseObserver.onCompleted();
    }

    @Override
    public void getDirectParticipants(
            GetDirectParticipantsRequest request,
            StreamObserver<GetDirectParticipantsResponse> responseObserver
    ) {
        GetDirectParticipantsResponse.Builder response = GetDirectParticipantsResponse.newBuilder();
        try {
            UUID conversationId = uuid("conversation_id", request.getConversationId());
            Optional<DirectConversationStore.Pair> pair = directCards && directConversations != null
                    ? directConversations.findParticipants(conversationId)
                    : Optional.empty();
            if (pair.isPresent()) {
                EffectiveChatRules rules = ruleService.getEffectiveRules(request.getOrgId(), request.getRegion());
                response.addUserIds(pair.get().low().toString())
                        .addUserIds(pair.get().high().toString())
                        .setCanWrite(rules.chatEnabled() && rules.directMessagesEnabled()
                                && membership != null && !membership.isDirectBlocked(conversationId));
            }
        } catch (ChatException ex) {
            responseObserver.onError(status(ex.getReason()).withDescription(ex.getMessage()).asRuntimeException());
            return;
        } catch (RuntimeException ex) {
            log.error("Could not look up the participants of conversation {}", request.getConversationId(), ex);
            responseObserver.onError(
                    Status.INTERNAL.withDescription("Could not look up the conversation").asRuntimeException());
            return;
        }
        responseObserver.onNext(response.build());
        responseObserver.onCompleted();
    }

    @Override
    public void postDirectCallMessage(
            PostDirectCallMessageRequest request,
            StreamObserver<PostSystemMessageResponse> responseObserver
    ) {
        MessageDto message;
        try {
            UUID callId = uuid("call_id", request.getCallId());
            UUID callerId = uuid("caller_id", request.getCallerId());
            UUID calleeId = uuid("callee_id", request.getCalleeId());
            String text = request.getText().strip();
            if (callerId.equals(calleeId) || request.getDurationSeconds() < 0
                    || text.isEmpty() || text.length() > MessageService.MAX_CARD_PREVIEW_LENGTH) {
                throw new ChatException(ChatException.Reason.BAD_REQUEST,
                        "Two different people, a duration and a text are required");
            }
            CallInfo call = new CallInfo(
                    request.getVideo(), callOutcome(request.getOutcome()), request.getDurationSeconds());
            if (directConversations == null) {
                throw new ChatException(ChatException.Reason.UNAVAILABLE, "Direct conversations not enabled");
            }
            DirectConversation conversation = directConversations.getOrCreate(
                    callerId, calleeId, Instant.now().truncatedTo(ChronoUnit.MICROS));
            message = messageService.postCall(conversation.conversationId(), callerId, callId, call, text);
        } catch (ChatException ex) {
            responseObserver.onError(status(ex.getReason()).withDescription(ex.getMessage()).asRuntimeException());
            return;
        } catch (RuntimeException ex) {
            log.error("Could not post call {}", request.getCallId(), ex);
            responseObserver.onError(
                    Status.INTERNAL.withDescription("Could not post the message").asRuntimeException());
            return;
        }
        responseObserver.onNext(PostSystemMessageResponse.newBuilder()
                .setMessageId(message.messageId().toString())
                .build());
        responseObserver.onCompleted();
    }

    private static CallInfo.Outcome callOutcome(CallOutcome outcome) {
        return switch (outcome) {
            case CALL_OUTCOME_ANSWERED -> CallInfo.Outcome.ANSWERED;
            case CALL_OUTCOME_MISSED -> CallInfo.Outcome.MISSED;
            case CALL_OUTCOME_DECLINED -> CallInfo.Outcome.DECLINED;
            case CALL_OUTCOME_CANCELLED -> CallInfo.Outcome.CANCELLED;
            case CALL_OUTCOME_UNSPECIFIED, UNRECOGNIZED ->
                    throw new ChatException(ChatException.Reason.BAD_REQUEST, "outcome is required");
        };
    }

    private static UUID uuid(String field, String value) {
        try {
            return UUID.fromString(value.trim());
        } catch (IllegalArgumentException ex) {
            throw new ChatException(ChatException.Reason.BAD_REQUEST, field + " must be a UUID");
        }
    }

    private static MessageType messageType(CardType type) {
        return switch (type) {
            case CARD_TYPE_PHOTO -> MessageType.PHOTO;
            case CARD_TYPE_VOICE -> MessageType.VOICE;
            case CARD_TYPE_FILE -> MessageType.FILE;
            case CARD_TYPE_EXPENSE -> MessageType.EXPENSE;
            case CARD_TYPE_EVENT -> MessageType.EVENT;
            case CARD_TYPE_LOCATION -> MessageType.LOCATION;
            case CARD_TYPE_PAYMENT -> MessageType.PAYMENT;
            case CARD_TYPE_UNSPECIFIED, UNRECOGNIZED ->
                    throw new ChatException(ChatException.Reason.BAD_REQUEST, "type must be a card type");
        };
    }

    private static Status status(ChatException.Reason reason) {
        return switch (reason) {
            case BAD_REQUEST -> Status.INVALID_ARGUMENT;
            case FORBIDDEN -> Status.PERMISSION_DENIED;
            case NOT_FOUND -> Status.NOT_FOUND;
            case TOO_MANY_REQUESTS -> Status.RESOURCE_EXHAUSTED;
            case CONFLICT -> Status.ABORTED;
            case UNAVAILABLE -> Status.UNAVAILABLE;
        };
    }
}
