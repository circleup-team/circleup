package com.circleup.auth.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.circleup.auth.dto.RegisterRequest;
import com.circleup.auth.entity.UserStatus;
import com.circleup.auth.grpc.TestMtlsCertSupport;
import com.circleup.auth.grpc.server.AuthGrpcServerLifecycle;
import com.circleup.auth.repository.UserRepository;
import com.circleup.auth.service.AuthService;
import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.proto.auth.v1.AuthServiceGrpc;
import com.circleup.proto.auth.v1.FindByEmailOrPhoneRequest;
import com.circleup.proto.auth.v1.GetRulesRequest;
import com.circleup.proto.auth.v1.GetUserAgeRequest;
import com.circleup.proto.auth.v1.GetUserRequest;
import com.circleup.proto.auth.v1.GetUsersByIdsRequest;
import io.grpc.ManagedChannel;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

/**
 * End-to-end PostgreSQL + Redis + Flyway + Spring Boot mTLS gRPC integration test using generated
 * {@code AuthServiceGrpc} stubs and {@link MtlsChannelFactory}.
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {
                "circleup.auth.jwt.allow-ephemeral-key-generation=true",
                "circleup.grpc.enabled=true",
                "circleup.grpc.port=0"
        }
)
@ExtendWith(DockerRequiredInCiCondition.class)
@Testcontainers
class AuthGrpcIntegrationTest {

    private static final Path TEMP_CERT_DIR;
    private static final TestMtlsCertSupport.CertBundle CERT_BUNDLE;

    static {
        try {
            TEMP_CERT_DIR = Files.createTempDirectory("circleup-auth-grpc-it-");
            CERT_BUNDLE = TestMtlsCertSupport.createBundle(TEMP_CERT_DIR);
        } catch (Exception ex) {
            throw new ExceptionInInitializerError(ex);
        }
    }

    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer(DockerImageName.parse("postgres:16-alpine"))
            .withDatabaseName("auth_db")
            .withUsername("auth_user")
            .withPassword("auth_test_pass");

    @Container
    @SuppressWarnings("resource")
    static final GenericContainer<?> REDIS = new GenericContainer<>(DockerImageName.parse("redis:7-alpine"))
            .withExposedPorts(6379)
            .waitingFor(Wait.forListeningPort());

    @DynamicPropertySource
    static void registerProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
        registry.add("circleup.certs.dir", () -> CERT_BUNDLE.certsRoot().toString());
    }

    @AfterAll
    static void cleanUpTempCerts() {
        TestMtlsCertSupport.deleteRecursively(TEMP_CERT_DIR);
    }

    @Autowired
    private AuthGrpcServerLifecycle grpcServerLifecycle;

    @Autowired
    private AuthService authService;

    @Autowired
    private UserRepository userRepository;

    @BeforeEach
    void cleanDatabase() {
        userRepository.deleteAll();
    }

    @Test
    void executesAllFiveRpcsAgainstPostgreSqlAndRedisOverMtls() {
        var activeRes = authService.register(new RegisterRequest(
                "Grpc Active",
                "grpc.active@example.com",
                "+919877700001",
                "Password1",
                LocalDate.of(2000, 1, 10),
                "in-south",
                "org-grpc"
        ));
        var blockedRes = authService.register(new RegisterRequest(
                "Grpc Blocked",
                "grpc.blocked@example.com",
                "+919877700002",
                "Password1",
                LocalDate.of(2005, 3, 20),
                "in-west",
                null
        ));

        UUID activeId = activeRes.user().id();
        UUID blockedId = blockedRes.user().id();
        UUID missingId = UUID.randomUUID();

        var blockedEntity = userRepository.findById(blockedId).orElseThrow();
        blockedEntity.setStatus(UserStatus.BLOCKED);
        userRepository.saveAndFlush(blockedEntity);

        try (MtlsChannelFactory factory =
                     MtlsChannelFactory.fromServiceDirectory(CERT_BUNDLE.certsRoot(), "group-service")) {
            ManagedChannel channel = factory.createChannel("localhost", grpcServerLifecycle.getPort());
            AuthServiceGrpc.AuthServiceBlockingStub stub = AuthServiceGrpc.newBlockingStub(channel);

            var single = stub.getUser(GetUserRequest.newBuilder().setUserId(activeId.toString()).build());
            assertThat(single.getUser().getName()).isEqualTo("Grpc Active");
            assertThat(single.getUser().hasOrgId()).isTrue();
            assertThat(single.getUser().getOrgId()).isEqualTo("org-grpc");

            var batch = stub.getUsersByIds(GetUsersByIdsRequest.newBuilder()
                    .addUserIds(activeId.toString())
                    .addUserIds(missingId.toString())
                    .addUserIds(blockedId.toString())
                    .addUserIds(activeId.toString())
                    .build());
            assertThat(batch.getUsersList()).hasSize(2);
            assertThat(batch.getMissingUserIdsList()).containsExactly(missingId.toString());

            var age = stub.getUserAge(GetUserAgeRequest.newBuilder().setUserId(blockedId.toString()).build());
            assertThat(age.getAgeYears()).isGreaterThanOrEqualTo(21);
            assertThat(age.getStatus()).isEqualTo(com.circleup.proto.auth.v1.UserStatus.USER_STATUS_BLOCKED);

            var foundByEmail = stub.findByEmailOrPhone(FindByEmailOrPhoneRequest.newBuilder()
                    .setEmail("GRPC.ACTIVE@example.com").build());
            assertThat(foundByEmail.getUser().getUserId()).isEqualTo(activeId.toString());

            var foundByPhone = stub.findByEmailOrPhone(FindByEmailOrPhoneRequest.newBuilder()
                    .setPhone("+919877700002").build());
            assertThat(foundByPhone.getUser().hasOrgId()).isFalse();
            assertThat(foundByPhone.getUser().getStatus())
                    .isEqualTo(com.circleup.proto.auth.v1.UserStatus.USER_STATUS_BLOCKED);

            var rules = stub.getRules(GetRulesRequest.newBuilder().setRegion("in-south").build());
            assertThat(rules.getMinAge()).isEqualTo(13);
            assertThat(rules.getMaxAge()).isEqualTo(100);
            assertThat(rules.getRegistrationEnabled()).isTrue();

            assertThatThrownBy(() -> stub.getUser(GetUserRequest.newBuilder().setUserId(missingId.toString()).build()))
                    .isInstanceOf(StatusRuntimeException.class)
                    .satisfies(ex -> assertThat(((StatusRuntimeException) ex).getStatus().getCode())
                            .isEqualTo(Status.Code.NOT_FOUND));
        }
    }
}

