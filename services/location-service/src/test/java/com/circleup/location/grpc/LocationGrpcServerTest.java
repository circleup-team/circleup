package com.circleup.location.grpc;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.location.service.ShareService;
import com.circleup.location.rules.LocationRuleService;
import com.circleup.location.rules.LocationRuleValues;
import com.circleup.proto.location.v1.*;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class LocationGrpcServerTest {
    private final ShareService lifecycle = mock(ShareService.class);
    private final LocationRuleService rules = mock(LocationRuleService.class);

    private void checkBatchedLookup(Path root) throws Exception {
        var ids = new java.util.HashSet<java.util.UUID>();
        for (int i = 0; i < 101; i++) ids.add(java.util.UUID.randomUUID());
        var calls = new java.util.concurrent.atomic.AtomicInteger();
        var fixture = new com.circleup.proto.auth.v1.AuthServiceGrpc.AuthServiceImplBase() {
            @Override public void getUsersByIds(com.circleup.proto.auth.v1.GetUsersByIdsRequest request,
                    io.grpc.stub.StreamObserver<com.circleup.proto.auth.v1.GetUsersByIdsResponse> out) {
                calls.incrementAndGet();
                var batch = com.circleup.proto.auth.v1.GetUsersByIdsResponse.newBuilder();
                for (String id : request.getUserIdsList().reversed())
                    batch.addUsers(com.circleup.proto.auth.v1.UserSummary.newBuilder().setUserId(id).setName("Synthetic"));
                out.onNext(batch.build());
                out.onCompleted();
            }
        };
        var backend = com.circleup.common.grpc.MtlsServerConfig.fromServiceDirectory(root, "auth-service")
                .createServerBuilder(0).addService(fixture).build().start();
        try (var client = new com.circleup.location.grpc.client.AuthClient(root.toString(), "localhost", backend.getPort())) {
            assertThat(client.profiles(ids).keySet()).isEqualTo(ids);
            assertThat(calls.get()).isEqualTo(2);
        } finally {
            backend.shutdownNow();
        }
    }

    @Test
    void missingCertificatesCannotStartServer(@TempDir Path empty) {
        var server = new LocationGrpcServer(new LocationGrpcService(rules, lifecycle), empty.toString(), 0);
        assertThatThrownBy(server::start).isInstanceOf(RuntimeException.class);
        assertThat(server.isRunning()).isFalse();
    }

    @Test
    void verifiesNetworkIdentityOptionalScopesAndCleanup(@TempDir Path dir) throws Exception {
        var certs = TestMtlsCertSupport.createBundle(dir);
        checkBatchedLookup(certs.certsRoot());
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
        var server = new LocationGrpcServer(new LocationGrpcService(rules, lifecycle), certs.certsRoot().toString(), 0);
        when(rules.effective(null, null)).thenReturn(new LocationRuleValues(true, 480, 2));
        when(rules.effective(null, "south")).thenReturn(new LocationRuleValues(true, 30, 2));
        when(rules.effective("org1", "south")).thenReturn(new LocationRuleValues(false, 30, 3));
        when(rules.effective(null, "!")).thenThrow(new IllegalArgumentException());
        when(rules.effective(null, "broken")).thenThrow(new IllegalStateException("sensitive"));
        server.start();
        try (var trusted = MtlsChannelFactory.fromServiceDirectory(certs.certsRoot(), "group-service");
             var wrong = MtlsChannelFactory.fromServiceDirectory(certs.certsRoot(), "location-service");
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
            var group = java.util.UUID.randomUUID();
            var user = java.util.UUID.randomUUID();
            var stop = StopUserSharesRequest.newBuilder().setGroupId(group.toString());
            var now = java.time.Instant.now();
            when(lifecycle.stopGroup(group, null)).thenReturn(new ShareService.Stopped(3, now));
            when(lifecycle.stopGroup(group, user)).thenReturn(new ShareService.Stopped(1, now));
            var all = stub.stopUserShares(stop.build());
            assertThat(all.getStoppedCount()).isEqualTo(3);
            assertThat(all.getStoppedAt().getSeconds()).isEqualTo(now.getEpochSecond());
            assertThat(all.getStoppedAt().getNanos()).isEqualTo(now.getNano());
            assertThat(stub.stopUserShares(stop.setUserId(user.toString()).build()).getStoppedCount()).isOne();
            for (String bad : java.util.List.of("", "1-1-1-1-1", "bad")) {
                assertThatThrownBy(() -> stub.stopUserShares(stop.setUserId(bad).build()))
                        .satisfies(ex -> assertThat(Status.fromThrowable(ex).getCode()).isEqualTo(Status.Code.INVALID_ARGUMENT));
            }
            var other = LocationServiceGrpc.newBlockingStub(wrong.createChannel("localhost", port))
                    .withDeadlineAfter(5, TimeUnit.SECONDS);
            assertThat(other.getRules(GetRulesRequest.getDefaultInstance()).getLocationEnabled()).isTrue();
            assertThatThrownBy(() -> other.stopUserShares(stop.clearUserId().build()))
                    .satisfies(ex -> assertThat(Status.fromThrowable(ex).getCode()).isEqualTo(Status.Code.PERMISSION_DENIED));
            verify(lifecycle).stopGroup(group, user);
            verify(lifecycle).stopGroup(group, null);
            verifyNoMoreInteractions(lifecycle);
            assertThatThrownBy(() -> stub.getRules(GetRulesRequest.newBuilder().setRegion("!").build()))
                    .satisfies(ex -> assertThat(Status.fromThrowable(ex).getCode()).isEqualTo(Status.Code.INVALID_ARGUMENT));
            assertThatThrownBy(() -> stub.getRules(GetRulesRequest.newBuilder().setRegion("broken").build()))
                    .hasMessageNotContaining("sensitive")
                    .satisfies(ex -> assertThat(Status.fromThrowable(ex).getCode()).isEqualTo(Status.Code.INTERNAL));
            var tls = io.grpc.netty.shaded.io.grpc.netty.GrpcSslContexts.forClient()
                    .trustManager(certs.caCert().toFile()).build();
            var anonymous = io.grpc.netty.shaded.io.grpc.netty.NettyChannelBuilder.forAddress("localhost", port)
                    .sslContext(tls).build();
            try {
                var client = LocationServiceGrpc.newBlockingStub(anonymous).withDeadlineAfter(5, TimeUnit.SECONDS);
                assertThatThrownBy(() -> client.stopUserShares(stop.build())).isInstanceOf(StatusRuntimeException.class);
            } finally {
                anonymous.shutdownNow();
            }
            var untrusted = LocationServiceGrpc.newBlockingStub(rogue.createChannel("localhost", port));
            assertThatThrownBy(() -> untrusted.withDeadlineAfter(5, TimeUnit.SECONDS)
                    .getRules(GetRulesRequest.getDefaultInstance())).isInstanceOf(StatusRuntimeException.class);
        } finally {
            server.stop();
        }
        assertThat(server.isRunning()).isFalse();
    }
}
