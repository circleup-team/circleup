package com.circleup.chat.grpc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.circleup.chat.grpc.server.ChatGrpcService;
import com.circleup.chat.rules.ChatRuleService;
import com.circleup.chat.rules.EffectiveChatRules;
import com.circleup.proto.chat.v1.ChatServiceGrpc;
import com.circleup.proto.chat.v1.GetRulesRequest;
import com.circleup.proto.chat.v1.GetRulesResponse;
import io.grpc.ManagedChannel;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class ChatGrpcServiceTest {

    private final ChatRuleService ruleService = mock(ChatRuleService.class);
    private Server server;
    private ManagedChannel channel;
    private ChatServiceGrpc.ChatServiceBlockingStub stub;

    @BeforeEach
    void startServer() throws Exception {
        String name = InProcessServerBuilder.generateName();
        server = InProcessServerBuilder.forName(name).directExecutor()
                .addService(new ChatGrpcService(ruleService)).build().start();
        channel = InProcessChannelBuilder.forName(name).directExecutor().build();
        stub = ChatServiceGrpc.newBlockingStub(channel);
    }

    @AfterEach
    void stopServer() {
        channel.shutdownNow();
        server.shutdownNow();
    }

    @Test
    void returnsAllThreeRules() {
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveChatRules(false, 500, 10));

        assertThat(stub.getRules(GetRulesRequest.newBuilder().setOrgId("org-1").setRegion("IN-KL").build()))
                .isEqualTo(GetRulesResponse.newBuilder()
                        .setChatEnabled(false)
                        .setMaxMessageLength(500)
                        .setMaxMessagesPerMinute(10)
                        .build());
    }

    @Test
    void hidesTheCauseOfAnUnexpectedFailure() {
        when(ruleService.getEffectiveRules("", "")).thenThrow(new IllegalStateException("redis password is wrong"));

        StatusRuntimeException ex = catchThrowableOfType(
                StatusRuntimeException.class, () -> stub.getRules(GetRulesRequest.getDefaultInstance()));

        assertThat(ex.getStatus().getCode()).isEqualTo(Status.Code.INTERNAL);
        assertThat(ex.getStatus().getDescription()).isEqualTo("Could not load chat rules");
    }
}
