package com.circleup.chat.grpc.server;

import com.circleup.chat.rules.ChatRuleService;
import com.circleup.chat.rules.EffectiveChatRules;
import com.circleup.proto.chat.v1.ChatServiceGrpc;
import com.circleup.proto.chat.v1.GetRulesRequest;
import com.circleup.proto.chat.v1.GetRulesResponse;
import io.grpc.Status;
import io.grpc.stub.StreamObserver;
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

    public ChatGrpcService(ChatRuleService ruleService) {
        this.ruleService = ruleService;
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
}
