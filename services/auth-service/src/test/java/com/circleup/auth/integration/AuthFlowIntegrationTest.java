package com.circleup.auth.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.not;
import static org.hamcrest.Matchers.nullValue;

import com.circleup.auth.dto.LogoutRequest;
import com.circleup.auth.entity.UserStatus;
import com.circleup.auth.repository.RefreshTokenRepository;
import com.circleup.auth.repository.UserRepository;
import com.circleup.auth.service.AuthRedisSecurityStore;
import com.circleup.auth.service.AuthService;
import com.circleup.auth.service.TokenService;
import io.restassured.RestAssured;
import io.restassured.http.ContentType;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.interfaces.RSAPublicKey;
import java.time.Duration;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "circleup.grpc.enabled=false"
)
@ExtendWith(DockerRequiredInCiCondition.class)
@Testcontainers
class AuthFlowIntegrationTest extends com.circleup.auth.grpc.AuthHttpsFixture {

    private static final KeyPair TEST_RSA_PAIR = generateRsaKeyPair();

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
        registry.add("circleup.auth.jwt.key-id", () -> "it-rs256-kid");
        registry.add("circleup.auth.jwt.private-key-pem", () -> toPem("PRIVATE KEY", TEST_RSA_PAIR.getPrivate().getEncoded()));
        registry.add("circleup.auth.jwt.public-key-pem", () -> toPem("PUBLIC KEY", TEST_RSA_PAIR.getPublic().getEncoded()));
    }

    @LocalServerPort
    private int port;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private RefreshTokenRepository refreshTokenRepository;

    @Autowired
    private TokenService tokenService;

    @Autowired
    private AuthService authService;

    @Autowired
    private StringRedisTemplate stringRedisTemplate;

    @BeforeEach
    void setUp() {
        RestAssured.port = port;
    }

    @Test
    void exercisesPostgresPersistedRegistrationLoginConcurrentRefreshRotationDuplicateRacesBlockedUserAndLogout()
            throws Exception {
        // 1. Register user via REST Assured against real PostgreSQL + Flyway V1 + Redis
        var reg = given()
                .contentType(ContentType.JSON)
                .body("""
                        {
                          "name":"Integration User",
                          "email":"it.user@example.com",
                          "phone":"+919800000001",
                          "password":"Password1",
                          "dateOfBirth":"2002-08-20",
                          "region":"in-south",
                          "orgId":"org-it"
                        }
                        """)
                .when()
                .post("/api/v1/auth/register")
                .then()
                .statusCode(201)
                .body("user.role", equalTo("USER"))
                .body("user.status", equalTo("ACTIVE"))
                .body("user.passwordHash", nullValue())
                .body(not(containsString("passwordHash")))
                .extract();

        UUID userId = UUID.fromString(reg.path("user.id"));
        String accessToken = reg.path("accessToken");
        String refreshToken = reg.path("refreshToken");

        // Verify password stored as BCrypt hash and refresh token stored ONLY as SHA-256 hash
        var savedUser = userRepository.findById(userId).orElseThrow();
        assertThat(savedUser.getPasswordHash()).startsWith("$2").isNotEqualTo("Password1");
        String tokenHash = tokenService.hashRefreshToken(refreshToken);
        assertThat(refreshTokenRepository.findByTokenHash(tokenHash)).isPresent();

        // Verify RS256 signature with public key from GET /api/v1/auth/public-key (zero private key exposure)
        given()
                .when()
                .get("/api/v1/auth/public-key")
                .then()
                .statusCode(200)
                .body("algorithm", equalTo("RS256"))
                .body("keyId", equalTo("it-rs256-kid"))
                .body("keys[0].d", nullValue())
                .body(not(containsString("PRIVATE KEY")));

        JwtDecoder externalDecoder = NimbusJwtDecoder
                .withPublicKey((RSAPublicKey) TEST_RSA_PAIR.getPublic())
                .signatureAlgorithm(SignatureAlgorithm.RS256)
                .build();
        Jwt jwt = externalDecoder.decode(accessToken);
        assertThat(jwt.getSubject()).isEqualTo(userId.toString());
        assertThat(jwt.getClaimAsString("role")).isEqualTo("USER");
        assertThat(jwt.getClaimAsString("region")).isEqualTo("in-south");
        assertThat(jwt.getClaimAsString("orgId")).isEqualTo("org-it");
        assertThat(UUID.fromString(jwt.getId())).isNotNull();

        // 1b. Forward-auth verify endpoint succeeds and emits X-User-* headers
        given()
                .header("Authorization", "Bearer " + accessToken)
                .when()
                .get("/api/v1/auth/verify")
                .then()
                .statusCode(200)
                .header("X-User-Id", userId.toString())
                .header("X-User-Role", "USER")
                .header("X-User-Region", "in-south")
                .header("X-User-Org", "org-it");

        // 2. Concurrent refresh-token reuse race against PostgreSQL row lock: 1 succeeds, 1 gets 401, only 1 new token
        long tokensBeforeRefreshRace = refreshTokenRepository.count();
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        List<Integer> statuses;
        String nextRefreshToken = null;
        try {
            Callable<RefreshAttempt> attempt = () -> {
                ready.countDown();
                start.await();
                var res = given()
                        .contentType(ContentType.JSON)
                        .body("{\"refreshToken\":\"" + refreshToken + "\"}")
                        .when()
                        .post("/api/v1/auth/refresh");
                return new RefreshAttempt(res.statusCode(), res.statusCode() == 200 ? res.path("refreshToken") : null);
            };
            Future<RefreshAttempt> f1 = pool.submit(attempt);
            Future<RefreshAttempt> f2 = pool.submit(attempt);
            ready.await();
            start.countDown();

            RefreshAttempt r1 = f1.get();
            RefreshAttempt r2 = f2.get();
            statuses = List.of(r1.status(), r2.status());
            nextRefreshToken = r1.nextToken() != null ? r1.nextToken() : r2.nextToken();
        } finally {
            pool.shutdownNow();
        }

        assertThat(statuses).containsExactlyInAnyOrder(200, 401);
        assertThat(nextRefreshToken).isNotBlank();
        assertThat(refreshTokenRepository.count()).isEqualTo(tokensBeforeRefreshRace + 1);

        // 3. Concurrent duplicate email & duplicate phone registrations against PostgreSQL unique constraints
        long usersBeforeRace = userRepository.count();
        List<Integer> dupEmailRace = runConcurrentRegistrations(
                """
                {"name":"Race Email 1","email":"dup.race@example.com","phone":"+919811111111","password":"Password1","dateOfBirth":"2001-01-01","region":"in-south"}
                """,
                """
                {"name":"Race Email 2","email":"DUP.RACE@example.com","phone":"+919811111112","password":"Password1","dateOfBirth":"2001-01-01","region":"in-south"}
                """
        );
        assertThat(dupEmailRace).containsExactlyInAnyOrder(201, 409);
        assertThat(userRepository.count()).isEqualTo(usersBeforeRace + 1);

        List<Integer> dupPhoneRace = runConcurrentRegistrations(
                """
                {"name":"Race Phone 1","email":"phone.race.1@example.com","phone":"+919822222222","password":"Password1","dateOfBirth":"2001-01-01","region":"in-south"}
                """,
                """
                {"name":"Race Phone 2","email":"phone.race.2@example.com","phone":"+919822222222","password":"Password1","dateOfBirth":"2001-01-01","region":"in-south"}
                """
        );
        assertThat(dupPhoneRace).containsExactlyInAnyOrder(201, 409);
        assertThat(userRepository.count()).isEqualTo(usersBeforeRace + 2);

        // 4. Logout revokes active refresh token in Postgres AND blacklists access token jti in Redis
        authService.logout(userId, "Bearer " + accessToken, new LogoutRequest(nextRefreshToken));
        assertThat(stringRedisTemplate.hasKey(AuthRedisSecurityStore.BLACKLIST_PREFIX + jwt.getId())).isTrue();
        Long blacklistTtl = stringRedisTemplate.getExpire(AuthRedisSecurityStore.BLACKLIST_PREFIX + jwt.getId());
        assertThat(blacklistTtl).isNotNull().isPositive();

        given()
                .header("Authorization", "Bearer " + accessToken)
                .when()
                .get("/api/v1/auth/verify")
                .then()
                .statusCode(401)
                .body("error", equalTo("TOKEN_REVOKED"));

        given()
                .contentType(ContentType.JSON)
                .body("{\"refreshToken\":\"" + nextRefreshToken + "\"}")
                .when()
                .post("/api/v1/auth/refresh")
                .then()
                .statusCode(401)
                .body("error", equalTo("TOKEN_REVOKED"));

        // 4b. TC-AUTH-03: 5 failed login attempts lock account in Redis for 15 minutes (429 ACCOUNT_LOCKED)
        given()
                .contentType(ContentType.JSON)
                .body("""
                        {
                          "name":"Lockout User",
                          "email":"lockout.it@example.com",
                          "phone":"+919800000099",
                          "password":"Password1",
                          "dateOfBirth":"2001-02-02",
                          "region":"in-south"
                        }
                        """)
                .when()
                .post("/api/v1/auth/register")
                .then()
                .statusCode(201);

        for (int attempt = 1; attempt <= 4; attempt++) {
            given()
                    .contentType(ContentType.JSON)
                    .body("{\"email\":\"lockout.it@example.com\",\"password\":\"WrongPass9\"}")
                    .when()
                    .post("/api/v1/auth/login")
                    .then()
                    .statusCode(401)
                    .body("error", equalTo("INVALID_CREDENTIALS"));
        }

        given()
                .contentType(ContentType.JSON)
                .body("{\"email\":\"lockout.it@example.com\",\"password\":\"WrongPass9\"}")
                .when()
                .post("/api/v1/auth/login")
                .then()
                .statusCode(429)
                .body("error", equalTo("ACCOUNT_LOCKED"));

        String failKey = AuthRedisSecurityStore.LOGIN_FAIL_PREFIX + "lockout.it@example.com";
        assertThat(stringRedisTemplate.opsForValue().get(failKey)).isEqualTo("5");
        Long lockTtl = stringRedisTemplate.getExpire(failKey);
        assertThat(lockTtl).isNotNull().isBetween(1L, Duration.ofMinutes(15).toSeconds());

        given()
                .contentType(ContentType.JSON)
                .body("{\"email\":\"lockout.it@example.com\",\"password\":\"Password1\"}")
                .when()
                .post("/api/v1/auth/login")
                .then()
                .statusCode(429)
                .body("error", equalTo("ACCOUNT_LOCKED"));

        // 4c. Lockout expiry restores login, forward-auth omits X-User-Org when absent, and success resets partial failures
        assertThat(stringRedisTemplate.delete(failKey)).isTrue();
        String unlockedAccessToken = given()
                .contentType(ContentType.JSON)
                .body("{\"email\":\"lockout.it@example.com\",\"password\":\"Password1\"}")
                .when()
                .post("/api/v1/auth/login")
                .then()
                .statusCode(200)
                .extract()
                .path("accessToken");

        given()
                .header("Authorization", "Bearer " + unlockedAccessToken)
                .when()
                .get("/api/v1/auth/verify")
                .then()
                .statusCode(200)
                .header("X-User-Role", "USER")
                .header("X-User-Region", "in-south")
                .header("X-User-Org", nullValue());

        for (int attempt = 1; attempt <= 2; attempt++) {
            given()
                    .contentType(ContentType.JSON)
                    .body("{\"email\":\"lockout.it@example.com\",\"password\":\"WrongPass9\"}")
                    .when()
                    .post("/api/v1/auth/login")
                    .then()
                    .statusCode(401)
                    .body("error", equalTo("INVALID_CREDENTIALS"));
        }
        assertThat(stringRedisTemplate.opsForValue().get(failKey)).isEqualTo("2");

        given()
                .contentType(ContentType.JSON)
                .body("{\"email\":\"lockout.it@example.com\",\"password\":\"Password1\"}")
                .when()
                .post("/api/v1/auth/login")
                .then()
                .statusCode(200);
        assertThat(stringRedisTemplate.hasKey(failKey)).isFalse();

        // 5. TC-AUTH-07: blocked user cannot login or refresh even with an unexpired token
        var loginRes = given()
                .contentType(ContentType.JSON)
                .body("{\"email\":\"it.user@example.com\",\"password\":\"Password1\"}")
                .when()
                .post("/api/v1/auth/login")
                .then()
                .statusCode(200)
                .extract();
        String freshBeforeBlock = loginRes.path("refreshToken");

        savedUser.setStatus(UserStatus.BLOCKED);
        userRepository.saveAndFlush(savedUser);

        given()
                .contentType(ContentType.JSON)
                .body("{\"email\":\"it.user@example.com\",\"password\":\"Password1\"}")
                .when()
                .post("/api/v1/auth/login")
                .then()
                .statusCode(403)
                .body("error", equalTo("ACCOUNT_BLOCKED"));

        given()
                .contentType(ContentType.JSON)
                .body("{\"refreshToken\":\"" + freshBeforeBlock + "\"}")
                .when()
                .post("/api/v1/auth/refresh")
                .then()
                .statusCode(403)
                .body("error", equalTo("ACCOUNT_BLOCKED"));
    }

    private static List<Integer> runConcurrentRegistrations(String body1, String body2) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            CountDownLatch ready = new CountDownLatch(2);
            CountDownLatch go = new CountDownLatch(1);
            Callable<Integer> c1 = () -> {
                ready.countDown();
                go.await();
                return given().contentType(ContentType.JSON).body(body1).when().post("/api/v1/auth/register").statusCode();
            };
            Callable<Integer> c2 = () -> {
                ready.countDown();
                go.await();
                return given().contentType(ContentType.JSON).body(body2).when().post("/api/v1/auth/register").statusCode();
            };
            Future<Integer> f1 = pool.submit(c1);
            Future<Integer> f2 = pool.submit(c2);
            ready.await();
            go.countDown();
            return List.of(f1.get(), f2.get());
        } finally {
            pool.shutdownNow();
        }
    }

    private record RefreshAttempt(int status, String nextToken) {
    }

    private static KeyPair generateRsaKeyPair() {
        try {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
            generator.initialize(2048);
            return generator.generateKeyPair();
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }

    private static String toPem(String label, byte[] der) {
        String body = Base64.getMimeEncoder(64, new byte[]{'\n'}).encodeToString(der);
        return "-----BEGIN " + label + "-----\n" + body + "\n-----END " + label + "-----";
    }
}
