package com.circleup.call.grpc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.circleup.call.calls.CallService;
import com.circleup.call.grpc.server.CallGrpcService;
import com.circleup.call.rules.CallRuleService;
import com.circleup.call.rules.EffectiveCallRules;
import com.circleup.proto.call.v1.CallServiceGrpc;
import com.circleup.proto.call.v1.GetRulesRequest;
import com.circleup.proto.call.v1.GetRulesResponse;
import io.grpc.ManagedChannel;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class CallRulesGrpcTest {

    private final CallRuleService ruleService = mock(CallRuleService.class);
    private Server server;
    private ManagedChannel channel;
    private CallServiceGrpc.CallServiceBlockingStub stub;

    @BeforeEach
    void startServer() throws Exception {
        String name = InProcessServerBuilder.generateName();
        server = InProcessServerBuilder.forName(name).directExecutor()
                .addService(new CallGrpcService(ruleService, mock(CallService.class))).build().start();
        channel = InProcessChannelBuilder.forName(name).directExecutor().build();
        stub = CallServiceGrpc.newBlockingStub(channel);
    }

    @AfterEach
    void stopServer() {
        channel.shutdownNow();
        server.shutdownNow();
    }

    @Test
    void returnsAllFiveRules() {
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveCallRules(true, 12, 30, false, true));

        assertThat(stub.getRules(GetRulesRequest.newBuilder().setOrgId("org-1").setRegion("IN-KL").build()))
                .isEqualTo(GetRulesResponse.newBuilder()
                        .setCallsEnabled(true)
                        .setMaxParticipants(12)
                        .setMaxDurationMinutes(30)
                        .setVideoAllowed(false)
                        .setDirectCallsEnabled(true)
                        .build());
    }

    @Test
    void hidesTheCauseOfAnUnexpectedFailure() {
        when(ruleService.getEffectiveRules("", "")).thenThrow(new IllegalStateException("redis password is wrong"));

        StatusRuntimeException ex = catchThrowableOfType(
                StatusRuntimeException.class, () -> stub.getRules(GetRulesRequest.getDefaultInstance()));

        assertThat(ex.getStatus().getCode()).isEqualTo(Status.Code.INTERNAL);
        assertThat(ex.getStatus().getDescription()).isEqualTo("Could not load call rules");
    }
}
