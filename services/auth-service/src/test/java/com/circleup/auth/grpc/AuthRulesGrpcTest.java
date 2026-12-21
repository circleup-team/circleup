package com.circleup.auth.grpc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.auth.grpc.server.AuthGrpcService;
import com.circleup.auth.mapper.AuthProtoMapper;
import com.circleup.auth.rules.AuthRuleService;
import com.circleup.auth.rules.EffectiveAuthRulesResponse;
import com.circleup.auth.service.AuthUserLookupService;
import com.circleup.proto.auth.v1.AuthServiceGrpc;
import com.circleup.proto.auth.v1.GetRulesRequest;
import com.circleup.proto.auth.v1.GetRulesResponse;
import io.grpc.ManagedChannel;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class AuthRulesGrpcTest {

    private AuthRuleService authRuleService;
    private Server server;
    private ManagedChannel channel;
    private AuthServiceGrpc.AuthServiceBlockingStub stub;

    @BeforeEach
    void setUp() throws Exception {
        authRuleService = mock(AuthRuleService.class);
        AuthUserLookupService authUserLookupService = mock(AuthUserLookupService.class);
        String serverName = InProcessServerBuilder.generateName();
        server = InProcessServerBuilder.forName(serverName)
                .directExecutor()
                .addService(new AuthGrpcService(authRuleService, authUserLookupService, new AuthProtoMapper()))
                .build()
                .start();
        channel = InProcessChannelBuilder.forName(serverName)
                .directExecutor()
                .build();
        stub = AuthServiceGrpc.newBlockingStub(channel);
    }

    @AfterEach
    void tearDown() throws Exception {
        channel.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
        server.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
    }

    @Test
    void returnsEffectiveRulesForOrgAndRegion() {
        when(authRuleService.getEffectiveRules("org-1", "in-south"))
                .thenReturn(new EffectiveAuthRulesResponse(16, 80, false, "org-1", "in-south"));

        GetRulesResponse response = stub.getRules(GetRulesRequest.newBuilder()
                .setRegion("in-south")
                .setOrgId("org-1")
                .build());

        assertThat(response.getMinAge()).isEqualTo(16);
        assertThat(response.getMaxAge()).isEqualTo(80);
        assertThat(response.getRegistrationEnabled()).isFalse();
        verify(authRuleService).getEffectiveRules("org-1", "in-south");
    }

    @Test
    void skipsOrgLookupWhenOrgIdIsAbsent() {
        when(authRuleService.getEffectiveRules(null, "in-south"))
                .thenReturn(new EffectiveAuthRulesResponse(13, 100, true, null, "in-south"));

        GetRulesResponse response = stub.getRules(GetRulesRequest.newBuilder()
                .setRegion("in-south")
                .build());

        assertThat(response.getMinAge()).isEqualTo(13);
        assertThat(response.getMaxAge()).isEqualTo(100);
        assertThat(response.getRegistrationEnabled()).isTrue();
        verify(authRuleService).getEffectiveRules(null, "in-south");
    }

    @Test
    void translatesIllegalArgumentIntoInvalidArgumentStatus() {
        when(authRuleService.getEffectiveRules("bad", "bad"))
                .thenThrow(new IllegalArgumentException("Invalid rule context"));

        assertThatThrownBy(() -> stub.getRules(GetRulesRequest.newBuilder()
                .setOrgId("bad")
                .setRegion("bad")
                .build()))
                .isInstanceOf(StatusRuntimeException.class)
                .satisfies(ex -> {
                    StatusRuntimeException sre = (StatusRuntimeException) ex;
                    assertThat(sre.getStatus().getCode()).isEqualTo(Status.Code.INVALID_ARGUMENT);
                });
    }
}

