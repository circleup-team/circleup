package com.circleup.chat.grpc.server;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.rules.ChatRuleService;
import com.circleup.chat.rules.EffectiveChatRules;
import com.circleup.proto.chat.v1.ChatServiceGrpc;
import com.circleup.proto.chat.v1.GetRulesRequest;
import com.circleup.proto.chat.v1.GetRulesResponse;
import com.circleup.proto.chat.v1.PostSystemMessageRequest;
import com.circleup.proto.chat.v1.PostSystemMessageResponse;
import io.grpc.Status;
import io.grpc.stub.StreamObserver;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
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

    public ChatGrpcService(ChatRuleService ruleService, MessageService messageService) {
        this.ruleService = ruleService;
        this.messageService = messageService;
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
}
