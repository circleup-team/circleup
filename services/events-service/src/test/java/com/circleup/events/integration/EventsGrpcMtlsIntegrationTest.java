package com.circleup.events.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.events.grpc.TestMtlsCerts;
import com.circleup.events.grpc.client.CallServiceClient;
import com.circleup.events.grpc.client.GroupServiceClient;
import com.circleup.events.grpc.server.EventsGrpcServerLifecycle;
import com.circleup.proto.events.v1.CancelGroupEventsRequest;
import com.circleup.proto.events.v1.EventsServiceGrpc;
import com.circleup.proto.events.v1.GetRulesRequest;
import io.grpc.ManagedChannel;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.netty.shaded.io.grpc.netty.GrpcSslContexts;
import io.grpc.netty.shaded.io.grpc.netty.NettyChannelBuilder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * The gRPC server as Group Service meets it when a group is deleted: mutual TLS on its own port,
 * with the real service behind it (PostgreSQL and Redis). Clients without a certificate of the
 * CircleUp CA are turned away.
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {
                "circleup.events.group-service.enabled=false",
                "circleup.events.call-service.enabled=false",
                "circleup.events.reminders.enabled=false",
                "circleup.grpc.enabled=true",
                "circleup.grpc.port=0"
        })
@Testcontainers(disabledWithoutDocker = true)
class EventsGrpcMtlsIntegrationTest {

    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID ORGANISER = UUID.randomUUID();

    private static final Path TEMP_DIR;
    private static final TestMtlsCerts.Bundle CERTS;

    static {
        try {
            TEMP_DIR = Files.createTempDirectory("circleup-events-grpc-");
            CERTS = TestMtlsCerts.create(TEMP_DIR);
        } catch (Exception ex) {
            throw new ExceptionInInitializerError(ex);
        }
    }

    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:16-alpine");

    @Container
    static final GenericContainer<?> REDIS = new GenericContainer<>("redis:7-alpine").withExposedPorts(6379);

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("circleup.certs.dir", () -> CERTS.certsRoot().toString());
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
    }

    /** Not called on this path. */
    @MockitoBean
    private GroupServiceClient groupServiceClient;
    @MockitoBean
    private CallServiceClient callServiceClient;

    @Autowired
    private EventsGrpcServerLifecycle grpcServer;
    @Autowired
    private JdbcTemplate jdbc;

    private MtlsChannelFactory groupService;
    private EventsServiceGrpc.EventsServiceBlockingStub stub;

    @AfterAll
    static void cleanUp() {
        TestMtlsCerts.delete(TEMP_DIR);
    }

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM events");
        groupService = MtlsChannelFactory.fromServiceDirectory(CERTS.certsRoot(), "group-service");
        stub = EventsServiceGrpc.newBlockingStub(groupService.createChannel("localhost", grpcServer.getPort()))
                .withDeadlineAfter(10, TimeUnit.SECONDS);
    }

    @AfterEach
    void closeChannels() {
        groupService.close();
    }

    @Test
    void groupServiceCancelsTheEventsOfADeletedGroup() {
        assertThat(grpcServer.isRunning()).isTrue();
        assertThat(grpcServer.getPort()).isPositive();
        UUID upcoming = insertEvent(GROUP, Instant.now().plus(1, ChronoUnit.DAYS));
        UUID past = insertEvent(GROUP, Instant.now().minus(1, ChronoUnit.DAYS));
        UUID otherGroup = insertEvent(UUID.randomUUID(), Instant.now().plus(1, ChronoUnit.DAYS));

        assertThat(stub.cancelGroupEvents(request(GROUP)).getCancelledCount()).isEqualTo(1);
        assertThat(stub.cancelGroupEvents(request(GROUP)).getCancelledCount()).as("a repeat").isZero();

        assertThat(status(upcoming)).isEqualTo("CANCELLED");
        assertThat(status(past)).isEqualTo("SCHEDULED");
        assertThat(status(otherGroup)).isEqualTo("SCHEDULED");
        assertThat(stub.getRules(GetRulesRequest.getDefaultInstance()).getMaxUpcomingEventsPerGroup()).isEqualTo(20);
        assertCode(() -> stub.cancelGroupEvents(CancelGroupEventsRequest.getDefaultInstance()),
                Status.Code.INVALID_ARGUMENT);
    }

    @Test
    void turnsAwayClientsWithoutACertificateOfTheCircleUpCa() throws Exception {
        int port = grpcServer.getPort();
        UUID upcoming = insertEvent(GROUP, Instant.now().plus(1, ChronoUnit.DAYS));

        assertRefused(NettyChannelBuilder.forAddress("localhost", port).usePlaintext().build());
        assertRefused(NettyChannelBuilder.forAddress("localhost", port)
                .sslContext(GrpcSslContexts.forClient().trustManager(CERTS.caCert().toFile()).build())
                .build());
        try (MtlsChannelFactory rogue = new MtlsChannelFactory(CERTS.rogueCert(), CERTS.rogueKey(), CERTS.caCert())) {
            assertCode(() -> EventsServiceGrpc.newBlockingStub(rogue.createChannel("localhost", port))
                    .withDeadlineAfter(10, TimeUnit.SECONDS)
                    .cancelGroupEvents(request(GROUP)), null);
        }
        assertThat(status(upcoming)).isEqualTo("SCHEDULED");
    }

    private static CancelGroupEventsRequest request(UUID groupId) {
        return CancelGroupEventsRequest.newBuilder().setGroupId(groupId.toString()).build();
    }

    private UUID insertEvent(UUID groupId, Instant startsAt) {
        return jdbc.queryForObject("""
                INSERT INTO events (group_id, title, starts_at, created_by) VALUES (?, 'Inserted', ?, ?)
                RETURNING id
                """, UUID.class, groupId, Timestamp.from(startsAt), ORGANISER);
    }

    private String status(UUID eventId) {
        return jdbc.queryForObject("SELECT status FROM events WHERE id = ?", String.class, eventId);
    }

    private void assertRefused(ManagedChannel channel) throws InterruptedException {
        try {
            assertCode(() -> EventsServiceGrpc.newBlockingStub(channel).withDeadlineAfter(10, TimeUnit.SECONDS)
                    .cancelGroupEvents(request(GROUP)), null);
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
}
