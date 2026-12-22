package com.circleup.events.grpc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.events.events.EventService;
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
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** The methods of {@code events.proto}: GetRules and CancelGroupEvents. */
class EventRulesGrpcTest {

    private final EventRuleService ruleService = mock(EventRuleService.class);
    private final EventService eventService = mock(EventService.class);
    private Server server;
    private ManagedChannel channel;
    private EventsServiceGrpc.EventsServiceBlockingStub stub;

    @BeforeEach
    void startServer() throws Exception {
        String name = InProcessServerBuilder.generateName();
        server = InProcessServerBuilder.forName(name).directExecutor()
                .addService(new EventsGrpcService(ruleService, eventService)).build().start();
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

    // --- CancelGroupEvents ---

    @Test
    void cancelsTheGroupsEventsAndSaysHowMany() {
        UUID group = UUID.randomUUID();
        when(eventService.cancelGroupEvents(group)).thenReturn(3);

        assertThat(stub.cancelGroupEvents(request(" " + group + " ")).getCancelledCount()).isEqualTo(3);
        verify(eventService).cancelGroupEvents(group);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "  ", "g1"})
    void refusesAGroupIdThatIsMissingOrNotAUuid(String groupId) {
        StatusRuntimeException ex = catchThrowableOfType(StatusRuntimeException.class,
                () -> stub.cancelGroupEvents(request(groupId)));

        assertThat(ex.getStatus().getCode()).isEqualTo(Status.Code.INVALID_ARGUMENT);
        assertThat(ex.getStatus().getDescription()).startsWith("group_id is");
        verifyNoInteractions(eventService);
    }

    @Test
    void hidesTheCauseOfAFailedCancel() {
        when(eventService.cancelGroupEvents(any())).thenThrow(new IllegalStateException("db at 10.0.0.5 is down"));

        StatusRuntimeException ex = catchThrowableOfType(StatusRuntimeException.class,
                () -> stub.cancelGroupEvents(request(UUID.randomUUID().toString())));

        assertThat(ex.getStatus().getCode()).isEqualTo(Status.Code.INTERNAL);
        assertThat(ex.getStatus().getDescription()).isEqualTo("Could not cancel the group's events");
    }

    private static CancelGroupEventsRequest request(String groupId) {
        return CancelGroupEventsRequest.newBuilder().setGroupId(groupId).build();
    }
}
