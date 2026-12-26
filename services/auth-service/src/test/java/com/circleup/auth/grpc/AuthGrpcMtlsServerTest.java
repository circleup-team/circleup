package com.circleup.auth.grpc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyIterable;
import static org.mockito.Mockito.when;

import com.circleup.auth.AuthServiceApplication;
import com.circleup.auth.entity.UserEntity;
import com.circleup.auth.entity.UserRole;
import com.circleup.auth.entity.UserStatus;
import com.circleup.auth.grpc.server.AuthGrpcServerLifecycle;
import com.circleup.auth.repository.AuthAuditLogRepository;
import com.circleup.auth.repository.RefreshTokenRepository;
import com.circleup.auth.repository.UserRepository;
import com.circleup.auth.rules.AuthRuleRepository;
import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.proto.auth.v1.AuthServiceGrpc;
import com.circleup.proto.auth.v1.FindByEmailOrPhoneRequest;
import com.circleup.proto.auth.v1.GetUserAgeRequest;
import com.circleup.proto.auth.v1.GetUserRequest;
import com.circleup.proto.auth.v1.GetUsersByIdsRequest;
import io.grpc.ManagedChannel;
import io.grpc.StatusRuntimeException;
import io.grpc.netty.shaded.io.grpc.netty.GrpcSslContexts;
import io.grpc.netty.shaded.io.grpc.netty.NettyChannelBuilder;
import io.grpc.netty.shaded.io.netty.handler.ssl.SslContext;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

/**
 * Verifies real Spring Boot startup of {@link AuthGrpcServerLifecycle} with mandatory mutual TLS,
 * stub calls via shared {@link MtlsChannelFactory}, HTTP server coexistence, and rejection of
 * plaintext, missing-certificate, and untrusted-CA gRPC clients.
 */
@SpringBootTest(
        classes = AuthServiceApplication.class,
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "circleup.auth.jwt.allow-ephemeral-key-generation=true",
                "circleup.grpc.enabled=true",
                "circleup.grpc.port=0",
                "spring.autoconfigure.exclude="
                        + "org.springframework.boot.jdbc.autoconfigure.DataSourceAutoConfiguration,"
                        + "org.springframework.boot.hibernate.autoconfigure.HibernateJpaAutoConfiguration,"
                        + "org.springframework.boot.data.jpa.autoconfigure.DataJpaRepositoriesAutoConfiguration,"
                        + "org.springframework.boot.flyway.autoconfigure.FlywayAutoConfiguration,"
                        + "org.springframework.boot.data.redis.autoconfigure.DataRedisAutoConfiguration,"
                        + "org.springframework.boot.data.redis.autoconfigure.DataRedisRepositoriesAutoConfiguration"
        }
)
class AuthGrpcMtlsServerTest {

    private static final Path TEMP_CERT_DIR;
    private static final TestMtlsCertSupport.CertBundle CERT_BUNDLE;

    static {
        try {
            TEMP_CERT_DIR = Files.createTempDirectory("circleup-auth-grpc-mtls-");
            CERT_BUNDLE = TestMtlsCertSupport.createBundle(TEMP_CERT_DIR);
        } catch (Exception ex) {
            throw new ExceptionInInitializerError(ex);
        }
    }

    @org.junit.jupiter.api.BeforeAll
    static void issueGatewayCerts() throws Exception {
        TestMtlsCertSupport.issueGatewayFixtures(TEMP_CERT_DIR);
    }

    @DynamicPropertySource
    static void registerProperties(DynamicPropertyRegistry registry) {
        registry.add("circleup.certs.dir", () -> CERT_BUNDLE.certsRoot().toString());
    }

    @AfterAll
    static void cleanUpTempCerts() {
        TestMtlsCertSupport.deleteRecursively(TEMP_CERT_DIR);
    }

    @Test
    void checksRealTlsPeerBeforeTrustingIdentity() throws Exception {
        Path root = CERT_BUNDLE.certsRoot();
        var uri = URI.create("https://localhost:" + httpPort + "/api/v1/admin/users");
        var request = HttpRequest.newBuilder(uri)
                .header("X-User-Id", UUID.randomUUID().toString())
                .header("X-User-Region", "south").header("X-User-Role", "USER")
                .header("X-Forwarded-Client-Cert", "apisix").build();
        var body = HttpResponse.BodyHandlers.discarding();
        // A client configured with a different CA cannot authenticate this HTTPS upstream.
        try (var wrongTrust = AuthHttpsFixture.client(AuthHttpsFixture.ROOT, null)) {
            assertThatThrownBy(() -> wrongTrust.send(request, body))
                    .isInstanceOf(javax.net.ssl.SSLHandshakeException.class);
        }
        try (var anonymous = AuthHttpsFixture.client(root, null);
             var group = AuthHttpsFixture.client(root, "group-service");
             var gateway = AuthHttpsFixture.client(root, "apisix");
             var other = AuthHttpsFixture.client(root, "wrong")) {
            assertThat(anonymous.send(request, body).statusCode()).isEqualTo(401);
            assertThat(group.send(request, body).statusCode()).isEqualTo(401);
            assertThat(other.send(request, body).statusCode()).isEqualTo(401);
            assertThat(gateway.send(HttpRequest.newBuilder(uri).build(), body).statusCode()).isEqualTo(401);
            assertThat(gateway.send(request, body).statusCode()).isEqualTo(403);
            var duplicate = HttpRequest.newBuilder(request, (k, v) -> true).header("X-User-Role", "ADMIN").build();
            assertThat(gateway.send(duplicate, body).statusCode()).isEqualTo(401);
            var profile = HttpRequest.newBuilder(request, (k, v) -> true)
                    .uri(uri.resolve("/api/v1/users/me")).build();
            var ops = org.mockito.Mockito.mock(org.springframework.data.redis.core.ValueOperations.class);
            org.mockito.Mockito.doReturn(ops).when(stringRedisTemplate).opsForValue();
            // Authenticated request reaches the controller and the empty test repository.
            assertThat(gateway.send(profile, body).statusCode()).isEqualTo(404);
        }
    }

    @Test
    void certificatePolicyRequiresSecureTransportAndDirectGatewayLeaf() throws Exception {
        var root = CERT_BUNDLE.certsRoot();
        var verifier = com.circleup.common.security.ApisixGatewayTrustVerifier.fromDirectory(root);
        var request = new org.springframework.mock.web.MockHttpServletRequest();
        String attr = "jakarta.servlet.request.X509Certificate";
        request.addHeader(attr, "apisix");
        request.setSecure(true);
        assertThat(verifier.isTrusted(request)).isFalse();
        request.setAttribute(attr, new java.security.cert.X509Certificate[0]);
        assertThat(verifier.isTrusted(request)).isFalse();
        for (String name : List.of("wrong", "group-service", "rogueGateway", "expired", "serveronly", "apisix")) {
            request.setAttribute(attr, new java.security.cert.X509Certificate[]{
                    AuthHttpsFixture.cert(root.resolve(name).resolve(name + ".crt"))});
            assertThat(verifier.isTrusted(request)).as(name).isEqualTo(name.equals("apisix"));
        }
        request.setSecure(false);
        assertThat(verifier.isTrusted(request)).isFalse();
        assertThat(com.circleup.common.security.ApisixGatewayTrustVerifier.fromDirectory(root.resolve("missing")))
                .isSameAs(com.circleup.common.security.GatewayHeaderFilter.GatewayTrustVerifier.FAIL_CLOSED);
    }

    @LocalServerPort
    private int httpPort;

    @Autowired
    private AuthGrpcServerLifecycle grpcServerLifecycle;

    @MockitoBean
    private UserRepository userRepository;

    @MockitoBean
    private RefreshTokenRepository refreshTokenRepository;

    @MockitoBean
    private com.circleup.auth.repository.UserSessionRepository userSessionRepository;

    @MockitoBean
    private AuthRuleRepository authRuleRepository;

    @MockitoBean
    private AuthAuditLogRepository authAuditLogRepository;

    @MockitoBean
    private com.circleup.auth.service.PasswordResetService passwordResetService;

    @MockitoBean
    private StringRedisTemplate stringRedisTemplate;

    @Test
    void acceptsTrustedMtlsClientCoexistsWithHttpAndRejectsUnauthenticatedClients() throws Exception {
        assertThat(grpcServerLifecycle.isRunning()).isTrue();
        int grpcPort = grpcServerLifecycle.getPort();
        assertThat(grpcPort).isPositive();
        assertThat(httpPort).isPositive().isNotEqualTo(grpcPort);

        HttpResponse<String> pubKeyRes = AuthHttpsFixture.client(CERT_BUNDLE.certsRoot(), null).send(
                HttpRequest.newBuilder(URI.create("https://localhost:" + httpPort + "/api/v1/auth/public-key"))
                        .GET()
                        .build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertThat(pubKeyRes.statusCode()).isEqualTo(200);

        UUID userId = UUID.fromString("12121212-1212-4121-8121-121212121212");
        UserEntity user = new UserEntity();
        user.setId(userId);
        user.setName("Group Caller");
        user.setEmail("caller@example.com");
        user.setPhone("+919811111111");
        user.setPasswordHash("$2a$10$hidden");
        user.setDateOfBirth(LocalDate.of(1999, 1, 15));
        user.setRegion("in-south");
        user.setOrgId("org-net");
        user.setRole(UserRole.USER);
        user.setStatus(UserStatus.ACTIVE);
        user.setCreatedAt(Instant.parse("2026-12-21T01:00:00Z"));
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(userRepository.findAllById(anyIterable())).thenReturn(List.of(user));
        when(userRepository.findByEmailIgnoreCase("caller@example.com")).thenReturn(Optional.of(user));

        // 1. Trusted mTLS client succeeds across RPCs
        try (MtlsChannelFactory factory =
                     MtlsChannelFactory.fromServiceDirectory(CERT_BUNDLE.certsRoot(), "group-service")) {
            ManagedChannel channel = factory.createChannel("localhost", grpcPort);
            AuthServiceGrpc.AuthServiceBlockingStub stub = AuthServiceGrpc.newBlockingStub(channel);

            assertThat(stub.getUser(GetUserRequest.newBuilder().setUserId(userId.toString()).build())
                    .getUser().getName()).isEqualTo("Group Caller");
            assertThat(stub.getUsersByIds(GetUsersByIdsRequest.newBuilder().addUserIds(userId.toString()).build())
                    .getUsersCount()).isEqualTo(1);
            assertThat(stub.getUserAge(GetUserAgeRequest.newBuilder().setUserId(userId.toString()).build())
                    .getAgeYears()).isGreaterThanOrEqualTo(27);
            assertThat(stub.findByEmailOrPhone(FindByEmailOrPhoneRequest.newBuilder()
                    .setEmail("caller@example.com").build()).getUser().getOrgId()).isEqualTo("org-net");
        }

        // 2. Plaintext gRPC client fails (no plaintext fallback allowed)
        ManagedChannel plaintext = NettyChannelBuilder.forAddress("localhost", grpcPort)
                .usePlaintext()
                .build();
        try {
            AuthServiceGrpc.AuthServiceBlockingStub plainStub = AuthServiceGrpc.newBlockingStub(plaintext);
            assertThatThrownBy(() -> plainStub.getUser(GetUserRequest.newBuilder().setUserId(userId.toString()).build()))
                    .isInstanceOf(StatusRuntimeException.class);
        } finally {
            plaintext.shutdownNow().awaitTermination(2, TimeUnit.SECONDS);
        }

        // 3. TLS client missing client certificate is rejected
        SslContext noClientCertCtx = GrpcSslContexts.forClient()
                .trustManager(CERT_BUNDLE.caCert().toFile())
                .build();
        ManagedChannel noCertChannel = NettyChannelBuilder.forAddress("localhost", grpcPort)
                .sslContext(noClientCertCtx)
                .build();
        try {
            AuthServiceGrpc.AuthServiceBlockingStub noCertStub = AuthServiceGrpc.newBlockingStub(noCertChannel);
            assertThatThrownBy(() -> noCertStub.getUser(GetUserRequest.newBuilder().setUserId(userId.toString()).build()))
                    .isInstanceOf(StatusRuntimeException.class);
        } finally {
            noCertChannel.shutdownNow().awaitTermination(2, TimeUnit.SECONDS);
        }

        // 4. Client presenting certificate signed by untrusted Rogue CA is rejected
        try (MtlsChannelFactory rogueFactory = new MtlsChannelFactory(
                CERT_BUNDLE.rogueCert(), CERT_BUNDLE.rogueKey(), CERT_BUNDLE.caCert())) {
            ManagedChannel rogueChannel = rogueFactory.createChannel("localhost", grpcPort);
            AuthServiceGrpc.AuthServiceBlockingStub rogueStub = AuthServiceGrpc.newBlockingStub(rogueChannel);
            assertThatThrownBy(() -> rogueStub.getUser(GetUserRequest.newBuilder().setUserId(userId.toString()).build()))
                    .isInstanceOf(StatusRuntimeException.class);
        }
    }
}

