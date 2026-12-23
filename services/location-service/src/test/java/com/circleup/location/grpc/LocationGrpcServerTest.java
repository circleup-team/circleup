package com.circleup.location.grpc;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.location.rules.LocationRuleService;
import com.circleup.location.rules.LocationRuleValues;
import com.circleup.location.service.ShareService;
import com.circleup.proto.location.v1.*;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class LocationGrpcServerTest {
    private static final Instant NOW = Instant.parse("2026-12-23T10:00:00Z");

    private final LocationRuleService rules = mock(LocationRuleService.class);
    private final ShareService shares = mock(ShareService.class);
    private final Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);

    private LocationGrpcService service() {
        return new LocationGrpcService(rules, shares, clock);
    }

    @Test
    void missingCertificatesCannotStartServer(@TempDir Path empty) {
        var server = new LocationGrpcServer(service(), empty.toString(), 0);
        assertThatThrownBy(server::start).isInstanceOf(RuntimeException.class);
        assertThat(server.isRunning()).isFalse();
    }

    @Test
    void verifiesNetworkIdentityOptionalScopesAndStopUserShares(@TempDir Path dir) throws Exception {
        var certs = TestMtlsCertSupport.createBundle(dir);
        var verifier = com.circleup.common.security.ApisixGatewayTrustVerifier.fromDirectory(certs.certsRoot());
        var httpsRequest = new org.springframework.mock.web.MockHttpServletRequest();
        httpsRequest.setSecure(true);
        assertThat(verifier.isTrusted(httpsRequest)).isFalse();
        for (String name : java.util.List.of("apisix", "group-service", "location-service")) {
            try (var input = java.nio.file.Files.newInputStream(certs.certsRoot().resolve(name + "/" + name + ".crt"))) {
                var leaf = (java.security.cert.X509Certificate)
                        java.security.cert.CertificateFactory.getInstance("X.509").generateCertificate(input);
                httpsRequest.setAttribute("jakarta.servlet.request.X509Certificate", new java.security.cert.X509Certificate[]{leaf});
                assertThat(verifier.isTrusted(httpsRequest)).isEqualTo(name.equals("apisix"));
            }
        }
        var server = new LocationGrpcServer(service(), certs.certsRoot().toString(), 0);
        when(rules.effective(null, null)).thenReturn(new LocationRuleValues(true, 480, 2));
        when(rules.effective(null, "south")).thenReturn(new LocationRuleValues(true, 30, 2));
        when(rules.effective("org1", "south")).thenReturn(new LocationRuleValues(false, 30, 3));
        when(rules.effective(null, "!")).thenThrow(new IllegalArgumentException());
        when(rules.effective(null, "broken")).thenThrow(new IllegalStateException("sensitive"));
        server.start();
        try (var trusted = MtlsChannelFactory.fromServiceDirectory(certs.certsRoot(), "group-service");
             var rogue = new MtlsChannelFactory(certs.rogueCert(), certs.rogueKey(), certs.caCert())) {
            int port = server.boundPort();
            server.start();
            assertThat(server.boundPort()).isEqualTo(port).isPositive();
            var stub = LocationServiceGrpc.newBlockingStub(trusted.createChannel("localhost", port))
                    .withDeadlineAfter(20, TimeUnit.SECONDS);
            var global = stub.getRules(GetRulesRequest.getDefaultInstance());
            assertThat(global.getLocationEnabled()).isTrue();
            assertThat(global.getMaxLiveShareDurationMinutes()).isEqualTo(480);
            assertThat(global.getMinSecondsBetweenUpdates()).isEqualTo(2);
            var request = GetRulesRequest.newBuilder().setRegion("south");
            assertThat(stub.getRules(request.build()).getMaxLiveShareDurationMinutes()).isEqualTo(30);
            var org = stub.getRules(request.setOrgId("org1").build());
            assertThat(org.getLocationEnabled()).isFalse();
            assertThat(org.getMinSecondsBetweenUpdates()).isEqualTo(3);
            assertThatThrownBy(() -> stub.stopUserShares(StopUserSharesRequest.getDefaultInstance()))
                    .satisfies(ex -> assertThat(Status.fromThrowable(ex).getCode()).isEqualTo(Status.Code.INVALID_ARGUMENT));
            UUID group = UUID.randomUUID();
            UUID member = UUID.randomUUID();
            when(shares.stopGroupShares(group, member)).thenReturn(1);
            when(shares.stopGroupShares(group, null)).thenReturn(3);
            var leave = stub.stopUserShares(StopUserSharesRequest.newBuilder()
                    .setGroupId(group.toString()).setUserId(member.toString()).build());
            assertThat(leave.getStoppedCount()).isEqualTo(1);
            assertThat(leave.getStoppedAt().getSeconds()).isEqualTo(NOW.getEpochSecond());
            var deleted = stub.stopUserShares(StopUserSharesRequest.newBuilder().setGroupId(group.toString()).build());
            assertThat(deleted.getStoppedCount()).isEqualTo(3);
            UUID broken = UUID.randomUUID();
            when(shares.stopGroupShares(broken, null)).thenThrow(new IllegalStateException("sensitive"));
            assertThatThrownBy(() -> stub.stopUserShares(StopUserSharesRequest.newBuilder()
                    .setGroupId(broken.toString()).build()))
                    .hasMessageNotContaining("sensitive")
                    .satisfies(ex -> assertThat(Status.fromThrowable(ex).getCode()).isEqualTo(Status.Code.INTERNAL));
            assertThatThrownBy(() -> stub.getRules(GetRulesRequest.newBuilder().setRegion("!").build()))
                    .satisfies(ex -> assertThat(Status.fromThrowable(ex).getCode()).isEqualTo(Status.Code.INVALID_ARGUMENT));
            assertThatThrownBy(() -> stub.getRules(GetRulesRequest.newBuilder().setRegion("broken").build()))
                    .hasMessageNotContaining("sensitive")
                    .satisfies(ex -> assertThat(Status.fromThrowable(ex).getCode()).isEqualTo(Status.Code.INTERNAL));
            var untrusted = LocationServiceGrpc.newBlockingStub(rogue.createChannel("localhost", port));
            assertThatThrownBy(() -> untrusted.withDeadlineAfter(5, TimeUnit.SECONDS)
                    .getRules(GetRulesRequest.getDefaultInstance())).isInstanceOf(StatusRuntimeException.class);
        } finally {
            server.stop();
        }
        assertThat(server.isRunning()).isFalse();
    }
}
