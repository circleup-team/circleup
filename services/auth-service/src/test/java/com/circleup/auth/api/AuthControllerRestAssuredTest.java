package com.circleup.auth.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.not;
import static org.hamcrest.Matchers.notNullValue;
import static org.hamcrest.Matchers.nullValue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.circleup.auth.AuthServiceApplication;
import com.circleup.auth.dto.LogoutRequest;
import com.circleup.auth.entity.AuthAuditLogEntity;
import com.circleup.auth.entity.RefreshTokenEntity;
import com.circleup.auth.entity.UserEntity;
import com.circleup.auth.entity.UserStatus;
import com.circleup.auth.repository.AuthAuditLogRepository;
import com.circleup.auth.repository.RefreshTokenRepository;
import com.circleup.auth.repository.UserRepository;
import com.circleup.auth.rules.AuthRuleEntity;
import com.circleup.auth.rules.AuthRuleRepository;
import com.circleup.auth.service.AuthRedisSecurityStore;
import com.circleup.auth.service.AuthService;
import com.circleup.common.rules.RuleScope;
import io.restassured.RestAssured;
import io.restassured.http.ContentType;
import java.security.KeyFactory;
import java.security.interfaces.RSAPublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

@SpringBootTest(
        classes = AuthServiceApplication.class,
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "circleup.auth.jwt.allow-ephemeral-key-generation=true",
                "circleup.auth.jwt.key-id=ra-test-kid",
                "circleup.grpc.enabled=false",
                "spring.autoconfigure.exclude="
                        + "org.springframework.boot.jdbc.autoconfigure.DataSourceAutoConfiguration,"
                        + "org.springframework.boot.hibernate.autoconfigure.HibernateJpaAutoConfiguration,"
                        + "org.springframework.boot.data.jpa.autoconfigure.DataJpaRepositoriesAutoConfiguration,"
                        + "org.springframework.boot.flyway.autoconfigure.FlywayAutoConfiguration,"
                        + "org.springframework.boot.data.redis.autoconfigure.DataRedisAutoConfiguration,"
                        + "org.springframework.boot.data.redis.autoconfigure.DataRedisRepositoriesAutoConfiguration"
        }
)
class AuthControllerRestAssuredTest extends com.circleup.auth.grpc.AuthHttpsFixture {

    @LocalServerPort
    private int port;

    @Autowired
    private JwtDecoder jwtDecoder;

    @Autowired
    private AuthService authService;

    @Autowired
    private com.circleup.auth.service.TokenService tokenService;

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

    private final Map<UUID, UserEntity> usersById = new ConcurrentHashMap<>();
    private final Set<String> uniqueEmails = ConcurrentHashMap.newKeySet();
    private final Set<String> uniquePhones = ConcurrentHashMap.newKeySet();
    private final Map<String, RefreshTokenEntity> tokensByHash = new ConcurrentHashMap<>();
    private final Map<String, String> redisStore = new ConcurrentHashMap<>();
    private AuthRuleEntity globalRule;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        RestAssured.port = port;
        usersById.clear();
        uniqueEmails.clear();
        uniquePhones.clear();
        tokensByHash.clear();
        redisStore.clear();

        globalRule = new AuthRuleEntity();
        globalRule.setId(UUID.randomUUID());
        globalRule.setScope(RuleScope.GLOBAL);
        globalRule.setScopeId("GLOBAL");
        globalRule.setMinAge(13);
        globalRule.setMaxAge(100);
        globalRule.setRegistrationEnabled(true);
        globalRule.setUpdatedAt(Instant.now());

        when(userRepository.existsByEmailIgnoreCase(anyString())).thenAnswer(inv -> {
            String email = inv.getArgument(0);
            return usersById.values().stream().anyMatch(u -> u.getEmail().equalsIgnoreCase(email));
        });
        when(userRepository.existsByPhone(anyString())).thenAnswer(inv -> {
            String phone = inv.getArgument(0);
            return usersById.values().stream().anyMatch(u -> u.getPhone().equals(phone));
        });
        when(userRepository.findForLogin(anyString())).thenAnswer(inv -> {
            String email = inv.getArgument(0);
            return usersById.values().stream()
                    .filter(u -> u.getEmail().equalsIgnoreCase(email))
                    .findFirst();
        });
        when(userRepository.findByIdForUpdate(any(UUID.class))).thenAnswer(inv ->
                Optional.ofNullable(usersById.get(inv.getArgument(0))));
        when(userRepository.findById(any(UUID.class))).thenAnswer(inv ->
                Optional.ofNullable(usersById.get(inv.getArgument(0))));
        when(userRepository.saveAndFlush(any(UserEntity.class))).thenAnswer(inv -> {
            UserEntity u = inv.getArgument(0);
            if (u.getId() == null) {
                u.setId(UUID.randomUUID());
            }
            String emailKey = u.getEmail().toLowerCase();
            if (!usersById.containsKey(u.getId())) {
                if (!uniqueEmails.add(emailKey)) {
                    throw new DataIntegrityViolationException("duplicate key value violates unique constraint uk_users_email");
                }
                if (!uniquePhones.add(u.getPhone())) {
                    uniqueEmails.remove(emailKey);
                    throw new DataIntegrityViolationException("duplicate key value violates unique constraint uk_users_phone");
                }
            }
            usersById.put(u.getId(), u);
            return u;
        });

        when(refreshTokenRepository.saveAndFlush(any(RefreshTokenEntity.class))).thenAnswer(inv -> {
            RefreshTokenEntity t = inv.getArgument(0);
            if (t.getId() == null) {
                t.setId(UUID.randomUUID());
            }
            tokensByHash.put(t.getTokenHash(), t);
            return t;
        });
        when(refreshTokenRepository.findByTokenHash(anyString())).thenAnswer(inv ->
                Optional.ofNullable(tokensByHash.get(inv.getArgument(0))));
        when(refreshTokenRepository.consumeActiveToken(anyString(), any(Instant.class))).thenAnswer(inv -> {
            String hash = inv.getArgument(0);
            Instant now = inv.getArgument(1);
            RefreshTokenEntity t = tokensByHash.get(hash);
            if (t != null && t.getRevokedAt() == null && t.getExpiresAt().isAfter(now)) {
                synchronized (t) {
                    if (t.getRevokedAt() == null) {
                        t.setRevokedAt(now);
                        return 1;
                    }
                }
            }
            return 0;
        });

        when(authRuleRepository.findByScopeAndScopeId(RuleScope.GLOBAL, "GLOBAL"))
                .thenReturn(Optional.of(globalRule));
        when(authAuditLogRepository.saveAndFlush(any(AuthAuditLogEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        ValueOperations<String, String> ops = mock(ValueOperations.class);
        when(stringRedisTemplate.opsForValue()).thenReturn(ops);
        when(ops.get(anyString())).thenAnswer(inv -> redisStore.get(inv.<String>getArgument(0)));
        org.mockito.Mockito.doAnswer(inv -> {
            redisStore.put(inv.getArgument(0), inv.getArgument(1));
            return null;
        }).when(ops).set(anyString(), anyString(), any(Duration.class));
        when(ops.increment(anyString())).thenAnswer(inv -> {
            String key = inv.getArgument(0);
            String updated = redisStore.compute(key, (k, existing) -> {
                long next = existing == null ? 1L : Long.parseLong(existing) + 1L;
                return Long.toString(next);
            });
            return Long.parseLong(updated);
        });
        when(stringRedisTemplate.hasKey(anyString())).thenAnswer(inv -> redisStore.containsKey(inv.<String>getArgument(0)));
        when(stringRedisTemplate.expire(anyString(), any(Duration.class))).thenAnswer(inv ->
                redisStore.containsKey(inv.<String>getArgument(0)));
        when(stringRedisTemplate.delete(anyString())).thenAnswer(inv ->
                redisStore.remove(inv.<String>getArgument(0)) != null);
    }

    @Test
    void exercisesFullRegisterLoginPublicKeyRefreshAndSecurityViaRealHttp() throws Exception {
        // 1. Register adult user via REST Assured
        var registerResp = given()
                .contentType(ContentType.JSON)
                .body("""
                        {
                          "name":"Alice Demo",
                          "email":"Alice.Demo@example.com",
                          "phone":"+919876543210",
                          "password":"Password1",
                          "dateOfBirth":"2003-04-10",
                          "region":"in-south",
                          "orgId":"org-demo",
                          "role":"ADMIN"
                        }
                        """)
                .when()
                .post("/api/v1/auth/register")
                .then()
                .statusCode(201)
                .body("tokenType", equalTo("Bearer"))
                .body("expiresIn", equalTo(900))
                .body("accessToken", notNullValue())
                .body("refreshToken", notNullValue())
                .body("user.email", equalTo("alice.demo@example.com"))
                .body("user.role", equalTo("USER"))
                .body("user.status", equalTo("ACTIVE"))
                // TC-AUTH-08: even null password fields are forbidden in the response.
                .body(not(containsString("\"password\"")))
                .body(not(containsString("\"passwordHash\"")))
                .body(not(containsString("\"password_hash\"")))
                .body(not(containsString("Password1")))
                .extract();

        String accessToken = registerResp.path("accessToken");
        String refreshToken1 = registerResp.path("refreshToken");

        // 2. Public key endpoint exposes RSA JWK + PEM without any private parameters, and verifies JWT signature
        var pubResp = given()
                .when()
                .get("/api/v1/auth/public-key")
                .then()
                .statusCode(200)
                .body("algorithm", equalTo("RS256"))
                .body("keyId", equalTo("ra-test-kid"))
                .body("publicKeyPem", containsString("BEGIN PUBLIC KEY"))
                .body("keys[0].kty", equalTo("RSA"))
                .body("keys[0].d", nullValue())
                .body("keys[0].p", nullValue())
                .body("keys[0].q", nullValue())
                .body(not(containsString("PRIVATE KEY")))
                .extract();

        RSAPublicKey parsedPub = parseX509PublicKey(pubResp.path("publicKeyPem"));
        JwtDecoder pubDecoder = NimbusJwtDecoder.withPublicKey(parsedPub)
                .signatureAlgorithm(SignatureAlgorithm.RS256)
                .build();
        Jwt jwt = pubDecoder.decode(accessToken);
        assertThat(jwt.getHeaders()).containsEntry("alg", "RS256").containsEntry("kid", "ra-test-kid");
        assertThat(jwt.getClaimAsString("role")).isEqualTo("USER");
        assertThat(jwt.getClaimAsString("region")).isEqualTo("in-south");
        assertThat(jwt.getClaimAsString("orgId")).isEqualTo("org-demo");
        assertThat(UUID.fromString(jwt.getId())).isNotNull();
        assertThat(Duration.between(jwt.getIssuedAt(), jwt.getExpiresAt())).isEqualTo(Duration.ofMinutes(15));
        assertThat(jwtDecoder.decode(accessToken).getSubject()).isEqualTo(jwt.getSubject());

        // 3. TC-AUTH-01 underage -> 422 AGE_NOT_ALLOWED
        given()
                .contentType(ContentType.JSON)
                .body("""
                        {
                          "name":"Kid",
                          "email":"kid@example.com",
                          "phone":"+919876543211",
                          "password":"Password1",
                          "dateOfBirth":"%s",
                          "region":"in-south"
                        }
                        """.formatted(java.time.LocalDate.now(java.time.ZoneOffset.UTC).minusYears(12)))
                .when()
                .post("/api/v1/auth/register")
                .then()
                .statusCode(422)
                .body("error", equalTo("AGE_NOT_ALLOWED"));

        // 4. TC-AUTH-02 duplicate email -> 409 DUPLICATE_EMAIL
        given()
                .contentType(ContentType.JSON)
                .body("""
                        {
                          "name":"Alice Dup",
                          "email":"alice.demo@example.com",
                          "phone":"+919876543299",
                          "password":"Password1",
                          "dateOfBirth":"2001-01-01",
                          "region":"in-south"
                        }
                        """)
                .when()
                .post("/api/v1/auth/register")
                .then()
                .statusCode(409)
                .body("error", equalTo("DUPLICATE_EMAIL"));

        // 5. Login with wrong password -> 401; correct password -> 200
        given()
                .contentType(ContentType.JSON)
                .body("{\"email\":\"alice.demo@example.com\",\"password\":\"WrongPass9\"}")
                .when()
                .post("/api/v1/auth/login")
                .then()
                .statusCode(401);

        var loginResp = given()
                .contentType(ContentType.JSON)
                .body("{\"email\":\"alice.demo@example.com\",\"password\":\"Password1\"}")
                .when()
                .post("/api/v1/auth/login")
                .then()
                .statusCode(200)
                // TC-AUTH-08: even null password fields are forbidden in the response.
                .body(not(containsString("\"password\"")))
                .body(not(containsString("\"passwordHash\"")))
                .body(not(containsString("\"password_hash\"")))
                .body(not(containsString("Password1")))
                .extract();
        String refreshToken2 = loginResp.path("refreshToken");

        // 6. Concurrent 2-thread refresh-token rotation: exactly 1 succeeds (200) and 1 fails (401), 1 replacement created
        int tokensBeforeConcurrentRefresh = tokensByHash.size();
        List<Integer> refreshStatuses;
        String refreshToken3 = null;
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            CountDownLatch ready = new CountDownLatch(2);
            CountDownLatch go = new CountDownLatch(1);
            Callable<RefreshOutcome> task = () -> {
                ready.countDown();
                go.await();
                var r = given()
                        .contentType(ContentType.JSON)
                        .body("{\"refreshToken\":\"" + refreshToken2 + "\"}")
                        .when()
                        .post("/api/v1/auth/refresh");
                return new RefreshOutcome(r.statusCode(), r.statusCode() == 200 ? r.path("refreshToken") : null);
            };
            Future<RefreshOutcome> f1 = pool.submit(task);
            Future<RefreshOutcome> f2 = pool.submit(task);
            ready.await();
            go.countDown();
            RefreshOutcome o1 = f1.get();
            RefreshOutcome o2 = f2.get();
            refreshStatuses = List.of(o1.status(), o2.status());
            refreshToken3 = o1.token() != null ? o1.token() : o2.token();
        } finally {
            pool.shutdownNow();
        }
        assertThat(refreshStatuses).containsExactlyInAnyOrder(200, 401);
        assertThat(tokensByHash).hasSize(tokensBeforeConcurrentRefresh + 1);

        // 7. TC-AUTH-07 blocked user cannot login or refresh -> 403
        usersById.values().stream()
                .filter(u -> u.getEmail().equalsIgnoreCase("alice.demo@example.com"))
                .forEach(u -> u.setStatus(UserStatus.BLOCKED));

        given()
                .contentType(ContentType.JSON)
                .body("{\"email\":\"alice.demo@example.com\",\"password\":\"Password1\"}")
                .when()
                .post("/api/v1/auth/login")
                .then()
                .statusCode(403)
                .body("error", equalTo("ACCOUNT_BLOCKED"));

        given()
                .contentType(ContentType.JSON)
                .body("{\"refreshToken\":\"" + refreshToken3 + "\"}")
                .when()
                .post("/api/v1/auth/refresh")
                .then()
                .statusCode(403)
                .body("error", equalTo("ACCOUNT_BLOCKED"));

        // 8. Protected endpoints remain fail-closed against unauthenticated or spoofed gateway headers
        given()
                .header("X-User-Id", UUID.randomUUID().toString())
                .header("X-User-Role", "ADMIN")
                .header("X-User-Region", "in-south")
                .contentType(ContentType.JSON)
                .body("{\"refreshToken\":\"" + refreshToken1 + "\"}")
                .when()
                .post("/api/v1/auth/logout")
                .then()
                .statusCode(401);

        given()
                .header("X-User-Id", UUID.randomUUID().toString())
                .header("X-User-Role", "ADMIN")
                .header("X-User-Region", "in-south")
                .when()
                .get("/api/v1/admin/auth/rules")
                .then()
                .statusCode(401);
    }

    @Test
    void preventsConcurrentDuplicateEmailAndPhoneRegistrations() throws Exception {
        int usersBefore = usersById.size();
        // Race two identical email registrations (different phones)
        List<Integer> emailRaceStatuses = runConcurrentRegistrations(
                """
                {"name":"Race A","email":"race.email@example.com","phone":"+919111111111","password":"Password1","dateOfBirth":"2000-01-01","region":"in-south"}
                """,
                """
                {"name":"Race B","email":"RACE.EMAIL@example.com","phone":"+919111111112","password":"Password1","dateOfBirth":"2000-01-01","region":"in-south"}
                """
        );
        assertThat(emailRaceStatuses).containsExactlyInAnyOrder(201, 409);
        assertThat(usersById).hasSize(usersBefore + 1);

        // Race two identical phone registrations (different emails)
        List<Integer> phoneRaceStatuses = runConcurrentRegistrations(
                """
                {"name":"Phone A","email":"phone.a@example.com","phone":"+919222222222","password":"Password1","dateOfBirth":"2000-01-01","region":"in-south"}
                """,
                """
                {"name":"Phone B","email":"phone.b@example.com","phone":"+919222222222","password":"Password1","dateOfBirth":"2000-01-01","region":"in-south"}
                """
        );
        assertThat(phoneRaceStatuses).containsExactlyInAnyOrder(201, 409);
        assertThat(usersById).hasSize(usersBefore + 2);
    }

    @Test
    void verifiesTokensBlacklistsAccessJwtOnLogoutAndEnforcesFiveFailureLockout() {
        var reg = given()
                .contentType(ContentType.JSON)
                .body("""
                        {
                          "name":"Verify Lockout User",
                          "email":"verify.lock@example.com",
                          "phone":"+919833333333",
                          "password":"Password1",
                          "dateOfBirth":"2001-01-01",
                          "region":"in-south",
                          "orgId":"org-ra"
                        }
                        """)
                .when()
                .post("/api/v1/auth/register")
                .then()
                .statusCode(201)
                .extract();

        UUID userId = UUID.fromString(reg.path("user.id"));
        String accessToken = reg.path("accessToken");
        String refreshToken = reg.path("refreshToken");
        String jti = jwtDecoder.decode(accessToken).getId();

        // TC-AUTH-04: reject an expired signed token and a modified signature over HTTP.
        String expired = tokenService.issueAccessToken(usersById.get(userId), Instant.now().minus(Duration.ofHours(1)));
        int signature = accessToken.lastIndexOf('.') + 1;
        String changed = accessToken.substring(0, signature)
                + (accessToken.charAt(signature) == 'A' ? 'B' : 'A') + accessToken.substring(signature + 1);
        for (String rejected : java.util.List.of(expired, changed)) {
            given().header("Authorization", "Bearer " + rejected)
                    .get("/api/v1/auth/verify").then().statusCode(401);
        }

        // /api/v1/auth/verify accepts Bearer and Sec-WebSocket-Protocol bearer tokens
        given()
                .header("Authorization", "Bearer " + accessToken)
                .when()
                .get("/api/v1/auth/verify")
                .then()
                .statusCode(200)
                .header("X-User-Id", userId.toString())
                .header("X-User-Role", "USER")
                .header("X-User-Region", "in-south")
                .header("X-User-Org", "org-ra");

        given()
                .header("Sec-WebSocket-Protocol", "bearer, " + accessToken)
                .when()
                .get("/api/v1/auth/verify")
                .then()
                .statusCode(200)
                .header("X-User-Id", userId.toString());

        given()
                .when()
                .get("/api/v1/auth/verify")
                .then()
                .statusCode(401)
                .body("error", equalTo("INVALID_TOKEN"));

        // Logout blacklists access token jti in Redis -> /verify returns 401 TOKEN_REVOKED
        authService.logout(userId, "Bearer " + accessToken, new LogoutRequest(refreshToken));
        assertThat(redisStore).containsKey(AuthRedisSecurityStore.BLACKLIST_PREFIX + jti);

        given()
                .header("Authorization", "Bearer " + accessToken)
                .when()
                .get("/api/v1/auth/verify")
                .then()
                .statusCode(401)
                .body("error", equalTo("TOKEN_REVOKED"));

        // 5 consecutive failed logins trigger 429 ACCOUNT_LOCKED for even a valid 6th attempt
        for (int attempt = 1; attempt <= 4; attempt++) {
            given()
                    .contentType(ContentType.JSON)
                    .body("{\"email\":\"verify.lock@example.com\",\"password\":\"WrongPass9\"}")
                    .when()
                    .post("/api/v1/auth/login")
                    .then()
                    .statusCode(401)
                    .body("error", equalTo("INVALID_CREDENTIALS"));
        }

        given()
                .contentType(ContentType.JSON)
                .body("{\"email\":\"verify.lock@example.com\",\"password\":\"WrongPass9\"}")
                .when()
                .post("/api/v1/auth/login")
                .then()
                .statusCode(429)
                .body("error", equalTo("ACCOUNT_LOCKED"));

        given()
                .contentType(ContentType.JSON)
                .body("{\"email\":\"verify.lock@example.com\",\"password\":\"Password1\"}")
                .when()
                .post("/api/v1/auth/login")
                .then()
                .statusCode(429)
                .body("error", equalTo("ACCOUNT_LOCKED"));
    }

    private List<Integer> runConcurrentRegistrations(String body1, String body2) throws Exception {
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

    private static RSAPublicKey parseX509PublicKey(String pem) throws Exception {
        String base64 = pem
                .replace("-----BEGIN PUBLIC KEY-----", "")
                .replace("-----END PUBLIC KEY-----", "")
                .replaceAll("\\s+", "");
        byte[] der = Base64.getDecoder().decode(base64);
        return (RSAPublicKey) KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(der));
    }

    private record RefreshOutcome(int status, String token) {
    }
}
