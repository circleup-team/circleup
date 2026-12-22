package com.circleup.events.grpc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.circleup.events.grpc.server.EventsGrpcService;
import com.circleup.events.rules.EffectiveEventRules;
import com.circleup.events.rules.EventRuleService;
import com.circleup.proto.events.v1.CancelGroupEventsRequest;
import com.circleup.proto.events.v1.EventsServiceGrpc;
import com.circleup.proto.events.v1.GetRulesRequest;
import com.circleup.proto.events.v1.GetRulesResponse;
import io.grpc.ManagedChannel;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class EventRulesGrpcTest {

    private final EventRuleService ruleService = mock(EventRuleService.class);
    private Server server;
    private ManagedChannel channel;
    private EventsServiceGrpc.EventsServiceBlockingStub stub;

    @BeforeEach
    void startServer() throws Exception {
        String name = InProcessServerBuilder.generateName();
        server = InProcessServerBuilder.forName(name).directExecutor()
                .addService(new EventsGrpcService(ruleService)).build().start();
        channel = InProcessChannelBuilder.forName(name).directExecutor().build();
        stub = EventsServiceGrpc.newBlockingStub(channel);
    }

    @AfterEach
    void stopServer() {
        channel.shutdownNow();
        server.shutdownNow();
    }

    @Test
    void returnsAllThreeRules() {
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveEventRules(false, 50, 1));

        assertThat(stub.getRules(GetRulesRequest.newBuilder().setOrgId("org-1").setRegion("IN-KL").build()))
                .isEqualTo(GetRulesResponse.newBuilder()
                        .setEventsEnabled(false)
                        .setMaxUpcomingEventsPerGroup(50)
                        .setMaxRemindersPerEvent(1)
                        .build());
    }

    @Test
    void hidesTheCauseOfAnUnexpectedFailure() {
        when(ruleService.getEffectiveRules("", "")).thenThrow(new IllegalStateException("redis password is wrong"));

        StatusRuntimeException ex = catchThrowableOfType(
                StatusRuntimeException.class, () -> stub.getRules(GetRulesRequest.getDefaultInstance()));

        assertThat(ex.getStatus().getCode()).isEqualTo(Status.Code.INTERNAL);
        assertThat(ex.getStatus().getDescription()).isEqualTo("Could not load event rules");
    }

    @Test
    void cancelGroupEventsIsNotOfferedYet() {
        StatusRuntimeException ex = catchThrowableOfType(StatusRuntimeException.class,
                () -> stub.cancelGroupEvents(CancelGroupEventsRequest.newBuilder().setGroupId("g1").build()));

        assertThat(ex.getStatus().getCode()).isEqualTo(Status.Code.UNIMPLEMENTED);
    }
}
