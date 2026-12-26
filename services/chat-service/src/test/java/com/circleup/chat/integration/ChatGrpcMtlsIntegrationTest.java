package com.circleup.chat.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.circleup.chat.grpc.TestMtlsCerts;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.grpc.server.ChatGrpcServerLifecycle;
import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.proto.chat.v1.ChatServiceGrpc;
import com.circleup.proto.chat.v1.GetRulesRequest;
import com.circleup.proto.chat.v1.GetRulesResponse;
import io.grpc.ManagedChannel;
import io.grpc.StatusRuntimeException;
import io.grpc.netty.shaded.io.grpc.netty.GrpcSslContexts;
import io.grpc.netty.shaded.io.grpc.netty.NettyChannelBuilder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * The gRPC server of {@code chat.proto} on its own port with mutual TLS, as other services meet it.
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {
                "circleup.chat.group-service.enabled=false",
                "circleup.grpc.enabled=true",
                "circleup.grpc.port=0"
        })
@Testcontainers(disabledWithoutDocker = true)
class ChatGrpcMtlsIntegrationTest {

    private static final Path TEMP_DIR;
    private static final TestMtlsCerts.Bundle CERTS;

    static {
        try {
            TEMP_DIR = Files.createTempDirectory("circleup-chat-grpc-");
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

    /** Not used here; replaces the mTLS client to Group Service. */
    @MockitoBean
    private GroupServiceClient groupServiceClient;

    @Autowired
    private ChatGrpcServerLifecycle grpcServer;

    @AfterAll
    static void cleanUp() {
        TestMtlsCerts.delete(TEMP_DIR);
    }

    @Test
    void anotherCircleUpServiceReadsTheGlobalRules() {
        try (MtlsChannelFactory eventsService =
                     MtlsChannelFactory.fromServiceDirectory(CERTS.certsRoot(), "events-service")) {
            GetRulesResponse rules = ChatServiceGrpc
                    .newBlockingStub(eventsService.createChannel("localhost", grpcServer.getPort()))
                    .withDeadlineAfter(10, TimeUnit.SECONDS)
                    .getRules(GetRulesRequest.newBuilder().setRegion("IN-KL").build());

            assertThat(rules).isEqualTo(GetRulesResponse.newBuilder()
                    .setChatEnabled(true)
                    .setMaxMessageLength(2000)
                    .setMaxMessagesPerMinute(30)
                    .setDirectMessagesEnabled(true)
                    .build());
        }
    }

    @Test
    void turnsAwayClientsWithoutACertificateOfTheCircleUpCa() throws Exception {
        int port = grpcServer.getPort();
        assertRefused(NettyChannelBuilder.forAddress("localhost", port).usePlaintext().build());
        assertRefused(NettyChannelBuilder.forAddress("localhost", port)
                .sslContext(GrpcSslContexts.forClient().trustManager(CERTS.caCert().toFile()).build())
                .build());
        try (MtlsChannelFactory rogue = new MtlsChannelFactory(CERTS.rogueCert(), CERTS.rogueKey(), CERTS.caCert())) {
            assertFails(rogue.createChannel("localhost", port));
        }
    }

    private static void assertRefused(ManagedChannel channel) throws InterruptedException {
        try {
            assertFails(channel);
        } finally {
            channel.shutdownNow().awaitTermination(2, TimeUnit.SECONDS);
        }
    }

    /** How a refused handshake surfaces depends on the TLS version, so any error will do. */
    private static void assertFails(io.grpc.Channel channel) {
        StatusRuntimeException ex = catchThrowableOfType(StatusRuntimeException.class, () ->
                ChatServiceGrpc.newBlockingStub(channel).withDeadlineAfter(10, TimeUnit.SECONDS)
                        .getRules(GetRulesRequest.getDefaultInstance()));
        assertThat(ex).as("expected a gRPC error").isNotNull();
    }
}
