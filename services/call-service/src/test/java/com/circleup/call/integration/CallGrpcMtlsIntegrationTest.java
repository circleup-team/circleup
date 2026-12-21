package com.circleup.call.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.circleup.call.grpc.TestMtlsCerts;
import com.circleup.call.grpc.client.GroupServiceClient;
import com.circleup.call.grpc.server.CallGrpcServerLifecycle;
import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.proto.call.v1.CallServiceGrpc;
import com.circleup.proto.call.v1.CallStatus;
import com.circleup.proto.call.v1.CallType;
import com.circleup.proto.call.v1.GetActiveCallRequest;
import com.circleup.proto.call.v1.GetRulesRequest;
import com.circleup.proto.call.v1.StartCallRequest;
import com.circleup.proto.call.v1.StartCallResponse;
import com.circleup.proto.group.GroupServiceGrpc;
import com.circleup.proto.group.IsMemberRequest;
import com.circleup.proto.group.IsMemberResponse;
import com.circleup.proto.group.NotifyGroupRequest;
import com.circleup.proto.group.NotifyResponse;
import io.grpc.ManagedChannel;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import io.grpc.netty.shaded.io.grpc.netty.GrpcSslContexts;
import io.grpc.netty.shaded.io.grpc.netty.NettyChannelBuilder;
import io.grpc.stub.StreamObserver;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.MountableFile;

/**
 * The gRPC server as Events Service meets it: mutual TLS on its own port, with the real service
 * behind it (PostgreSQL, Redis and LiveKit). Clients without a certificate of the CircleUp CA are
 * turned away.
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {
                "circleup.call.group-service.enabled=false",
                "circleup.call.auto-end.enabled=false",
                "circleup.grpc.enabled=true",
                "circleup.grpc.port=0"
        })
@Testcontainers(disabledWithoutDocker = true)
class CallGrpcMtlsIntegrationTest {

    private static final String LIVEKIT_SECRET = "circleup-integration-test-secret-000000";
    private static final String GROUP_SERVER_NAME = "call-it-grpc-groups";
    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID CALLER = UUID.randomUUID();
    private static final UUID EVENT = UUID.randomUUID();

    private static final Path TEMP_DIR;
    private static final TestMtlsCerts.Bundle CERTS;

    static {
        try {
            TEMP_DIR = Files.createTempDirectory("circleup-call-grpc-");
            CERTS = TestMtlsCerts.create(TEMP_DIR);
        } catch (Exception ex) {
            throw new ExceptionInInitializerError(ex);
        }
    }

    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:16-alpine");

    @Container
    static final GenericContainer<?> REDIS = new GenericContainer<>("redis:7-alpine").withExposedPorts(6379);

    @Container
    static final GenericContainer<?> LIVEKIT = new GenericContainer<>("livekit/livekit-server:v1.14.1")
            .withCopyFileToContainer(
                    MountableFile.forHostPath("../../infra/livekit/livekit.yaml"), "/etc/livekit/livekit.yaml")
            .withCommand("--config=/etc/livekit/livekit.yaml", "--node-ip=127.0.0.1")
            .withEnv("LIVEKIT_KEYS", "devkey: " + LIVEKIT_SECRET)
            .withExposedPorts(7880)
            .waitingFor(Wait.forHttp("/").forPort(7880).withStartupTimeout(Duration.ofMinutes(1)));

    static final FakeGroupService GROUPS = new FakeGroupService();
    static final Server GROUP_SERVER = startGroupServer();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("circleup.certs.dir", () -> CERTS.certsRoot().toString());
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
        registry.add("circleup.call.livekit.api-url",
                () -> "http://" + LIVEKIT.getHost() + ":" + LIVEKIT.getMappedPort(7880));
        registry.add("circleup.call.livekit.api-key", () -> "devkey");
        registry.add("circleup.call.livekit.api-secret", () -> LIVEKIT_SECRET);
    }

    @TestConfiguration
    static class FakeGroupServiceConfig {
        @Bean
        GroupServiceClient groupServiceClient() {
            return new GroupServiceClient(
                    GroupServiceGrpc.newBlockingStub(InProcessChannelBuilder.forName(GROUP_SERVER_NAME).build()),
                    Duration.ofSeconds(2));
        }
    }

    @Autowired
    private CallGrpcServerLifecycle grpcServer;
    @Autowired
    private JdbcTemplate jdbc;
    @Autowired
    private StringRedisTemplate redis;

    private MtlsChannelFactory eventsService;
    private CallServiceGrpc.CallServiceBlockingStub stub;

    @AfterAll
    static void cleanUp() {
        GROUP_SERVER.shutdownNow();
        TestMtlsCerts.delete(TEMP_DIR);
    }

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM calls");
        redis.execute((RedisCallback<Void>) connection -> {
            connection.serverCommands().flushDb();
            return null;
        });
        GROUPS.members.clear();
        GROUPS.notifications.clear();
        GROUPS.members.add(CALLER);

        eventsService = MtlsChannelFactory.fromServiceDirectory(CERTS.certsRoot(), "events-service");
        stub = CallServiceGrpc.newBlockingStub(eventsService.createChannel("localhost", grpcServer.getPort()))
                .withDeadlineAfter(10, TimeUnit.SECONDS);
    }

    @AfterEach
    void closeChannels() {
        eventsService.close();
    }

    @Test
    void eventsServiceStartsTheCallOfAnEventAndFindsIt() {
        assertThat(grpcServer.isRunning()).isTrue();
        assertThat(grpcServer.getPort()).isPositive();

        StartCallResponse started = stub.startCall(request(CALLER));

        assertThat(started.getCall().getStatus()).isEqualTo(CallStatus.CALL_STATUS_RINGING);
        assertThat(started.getCall().getType()).isEqualTo(CallType.CALL_TYPE_VIDEO);
        assertThat(started.getCall().getEventId()).isEqualTo(EVENT.toString());
        assertThat(jdbc.queryForObject("SELECT event_id FROM calls WHERE id = ?", UUID.class,
                UUID.fromString(started.getCall().getCallId()))).isEqualTo(EVENT);
        assertThat(GROUPS.notifications).singleElement()
                .satisfies(ring -> assertThat(ring.getDataMap()).containsEntry("eventId", EVENT.toString()));

        assertThat(stub.getActiveCall(GetActiveCallRequest.newBuilder().setGroupId(GROUP.toString()).build())
                .getCall()).isEqualTo(started.getCall());
        assertThat(stub.getActiveCall(GetActiveCallRequest.newBuilder().setGroupId(UUID.randomUUID().toString())
                .build()).hasCall()).isFalse();
        assertThat(stub.getRules(GetRulesRequest.getDefaultInstance()).getMaxDurationMinutes()).isEqualTo(60);
    }

    @Test
    void answersWithTheStatusCodesOfCallProto() {
        stub.startCall(request(CALLER));

        UUID other = UUID.randomUUID();
        GROUPS.members.add(other);
        assertCode(() -> stub.startCall(request(other)), Status.Code.ALREADY_EXISTS);
        assertCode(() -> stub.startCall(request(UUID.randomUUID())), Status.Code.PERMISSION_DENIED);
        assertCode(() -> stub.startCall(request(CALLER).toBuilder().clearGroupId().build()),
                Status.Code.INVALID_ARGUMENT);
    }

    @Test
    void turnsAwayClientsWithoutACertificateOfTheCircleUpCa() throws Exception {
        int port = grpcServer.getPort();

        assertRefused(NettyChannelBuilder.forAddress("localhost", port).usePlaintext().build());
        assertRefused(NettyChannelBuilder.forAddress("localhost", port)
                .sslContext(GrpcSslContexts.forClient().trustManager(CERTS.caCert().toFile()).build())
                .build());
        try (MtlsChannelFactory rogue = new MtlsChannelFactory(CERTS.rogueCert(), CERTS.rogueKey(), CERTS.caCert())) {
            assertCode(() -> CallServiceGrpc.newBlockingStub(rogue.createChannel("localhost", port))
                    .withDeadlineAfter(10, TimeUnit.SECONDS)
                    .getRules(GetRulesRequest.getDefaultInstance()), null);
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM calls", Integer.class)).isZero();
    }

    private static StartCallRequest request(UUID startedBy) {
        return StartCallRequest.newBuilder()
                .setGroupId(GROUP.toString())
                .setStartedBy(startedBy.toString())
                .setType(CallType.CALL_TYPE_VIDEO)
                .setEventId(EVENT.toString())
                .setRegion("IN-KL")
                .setOrgId("org-1")
                .build();
    }

    private void assertRefused(ManagedChannel channel) throws InterruptedException {
        try {
            assertCode(() -> CallServiceGrpc.newBlockingStub(channel).withDeadlineAfter(10, TimeUnit.SECONDS)
                    .startCall(request(CALLER)), null);
        } finally {
            channel.shutdownNow().awaitTermination(2, TimeUnit.SECONDS);
        }
    }

    /** @param code null for any error: how a refused handshake surfaces depends on the TLS version */
    private static void assertCode(Runnable call, Status.Code code) {
        StatusRuntimeException ex = catchThrowableOfType(StatusRuntimeException.class, call::run);
        assertThat(ex).as("expected a gRPC error").isNotNull();
        if (code != null) {
            assertThat(ex.getStatus().getCode()).isEqualTo(code);
        }
    }

    private static Server startGroupServer() {
        try {
            return InProcessServerBuilder.forName(GROUP_SERVER_NAME).addService(GROUPS).build().start();
        } catch (IOException ex) {
            throw new IllegalStateException(ex);
        }
    }

    static final class FakeGroupService extends GroupServiceGrpc.GroupServiceImplBase {

        final Set<UUID> members = ConcurrentHashMap.newKeySet();
        final List<NotifyGroupRequest> notifications = new CopyOnWriteArrayList<>();

        @Override
        public void isMember(IsMemberRequest request, StreamObserver<IsMemberResponse> observer) {
            boolean member = request.getGroupId().equals(GROUP.toString())
                    && members.contains(UUID.fromString(request.getUserId()));
            observer.onNext(IsMemberResponse.newBuilder().setIsMember(member).setRole("MEMBER").build());
            observer.onCompleted();
        }

        @Override
        public void notifyGroup(NotifyGroupRequest request, StreamObserver<NotifyResponse> observer) {
            notifications.add(request);
            observer.onNext(NotifyResponse.newBuilder().setSuccess(true).build());
            observer.onCompleted();
        }
    }
}
