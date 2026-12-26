package com.circleup.auth.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.equalTo;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.after;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;

import com.circleup.auth.repository.UserRepository;
import com.circleup.auth.service.AuthRedisSecurityStore;
import com.circleup.auth.service.PasswordResetService;
import com.circleup.auth.service.TokenService;
import io.restassured.RestAssured;
import io.restassured.http.ContentType;
import io.restassured.response.Response;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

/** "Forgot password" over HTTPS against real PostgreSQL and Redis; only the mail server is a mock. */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "circleup.grpc.enabled=false",
                "circleup.auth.jwt.allow-ephemeral-key-generation=true",
                "spring.mail.host=mail.test",
                "circleup.auth.password-reset.frontend-url=https://web.test/"
        }
)
@ExtendWith({DockerRequiredInCiCondition.class, OutputCaptureExtension.class})
@Testcontainers
class PasswordResetIntegrationTest extends com.circleup.auth.grpc.AuthHttpsFixture {

    private static final Pattern LINK =
            Pattern.compile("https://web\\.test/reset-password\\?token=([A-Za-z0-9_-]+)");
    private static final AtomicInteger NEXT = new AtomicInteger(1);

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
    }

    @LocalServerPort
    private int port;

    @MockitoBean
    private JavaMailSender mailSender;

    @Autowired
    private UserRepository users;

    @Autowired
    private TokenService tokenService;

    @Autowired
    private StringRedisTemplate redis;

    @Autowired
    private JdbcTemplate jdbc;

    private int person;
    private String email;
    private String ip;
    private String accessToken;
    private String refreshToken;
    private UUID userId;

    @BeforeEach
    void signUp() {
        RestAssured.port = port;
        person = NEXT.getAndIncrement();
        email = "reset." + person + "@example.com";
        ip = "203.0.113." + person;
        Response created = post("/api/v1/auth/register", """
                {"name":"Reset User","email":"%s","phone":"+9198111%05d","password":"OldPass12",
                 "dateOfBirth":"2001-02-02","region":"in-south"}""".formatted(email, person));
        assertThat(created.statusCode()).isEqualTo(201);
        accessToken = created.path("accessToken");
        refreshToken = created.path("refreshToken");
        userId = UUID.fromString(created.path("user.id"));
    }

    @Test
    void knownAndUnknownAddressesGetTheSameAnswer() {
        Response known = forgot(email.toUpperCase());
        Response unknown = forgot("nobody." + person + "@example.com");

        assertThat(known.statusCode()).isEqualTo(202);
        assertThat(unknown.statusCode()).isEqualTo(202);
        assertThat(known.<String>path("message")).isEqualTo(PasswordResetService.FORGOT_MESSAGE)
                .isEqualTo(unknown.path("message"));
        assertThat(known.jsonPath().getMap("").keySet()).isEqualTo(unknown.jsonPath().getMap("").keySet());

        SimpleMailMessage mail = onlyMail();
        assertThat(mail.getTo()).containsExactly(email);
        assertThat(mail.getSubject()).isEqualTo("Reset your CircleUp password");
        assertThat(mail.getText()).contains("30 minutes").doesNotContain("Google");
        verify(mailSender, after(300).times(1)).send(any(SimpleMailMessage.class));
    }

    @Test
    void resetSetsThePasswordOnceAndSignsOutEverywhere(CapturedOutput output) {
        forgot(email);
        String token = tokenIn(onlyMail());

        // Only the hash is stored, for 30 minutes.
        assertThat(jdbc.queryForObject("SELECT token_hash FROM password_reset_tokens WHERE user_id = ?",
                String.class, userId)).isEqualTo(tokenService.hashRefreshToken(token)).isNotEqualTo(token);
        assertThat(jdbc.queryForObject("SELECT EXTRACT(EPOCH FROM expires_at - created_at)::int "
                + "FROM password_reset_tokens WHERE user_id = ?", Integer.class, userId)).isEqualTo(1800);

        // Failed sign-ins before the reset must not keep the owner out after it.
        redis.opsForValue().set(AuthRedisSecurityStore.LOGIN_FAIL_PREFIX + email, "5");

        assertThat(resetWith(token, "NewPass34").statusCode()).isEqualTo(200);

        assertThat(login("OldPass12").statusCode()).isEqualTo(401);
        assertThat(login("NewPass34").statusCode()).isEqualTo(200);
        post("/api/v1/auth/refresh", "{\"refreshToken\":\"" + refreshToken + "\"}").then().statusCode(401);
        given().header("Authorization", "Bearer " + accessToken).get("/api/v1/auth/verify")
                .then().statusCode(401);

        var audit = jdbc.queryForMap("SELECT actor_id, target_scope_id, new_value FROM audit_log WHERE action = ?"
                + " AND target_scope_id = ?", "PASSWORD_RESET", userId.toString());
        assertThat(audit.get("actor_id")).isEqualTo(userId);
        assertThat(audit.get("new_value").toString()).doesNotContain("NewPass34").doesNotContain(token);

        // The link works once.
        resetWith(token, "Another56").then().statusCode(400).body("error", equalTo("INVALID_OR_EXPIRED_TOKEN"));
        assertThat(login("NewPass34").statusCode()).isEqualTo(200);

        assertThat(output.getAll()).doesNotContain(token).doesNotContain("NewPass34");
    }

    @Test
    void weakPasswordsAreRefusedAndLeaveTheLinkUsable() {
        forgot(email);
        String token = tokenIn(onlyMail());

        for (String weak : List.of("short1", "nodigitshere", "1".repeat(129), "é".repeat(40) + "1")) {
            resetWith(token, weak).then().statusCode(400);
        }
        assertThat(resetWith(token, "NewPass34").statusCode()).isEqualTo(200);
    }

    @Test
    void expiredReplacedAndUnknownLinksAreRefused() {
        forgot(email);
        String first = tokenIn(onlyMail());
        reset(mailSender);
        forgot(email);
        String second = tokenIn(onlyMail());

        assertInvalid(first);
        assertInvalid("made-up-token");

        jdbc.update("UPDATE password_reset_tokens SET expires_at = NOW() - INTERVAL '1 second' "
                + "WHERE user_id = ? AND used_at IS NULL", userId);
        assertInvalid(second);
        assertThat(login("OldPass12").statusCode()).isEqualTo(200);
    }

    @Test
    void aLinkDiesWhenThePasswordIsChangedOrTheAccountIsBlocked() {
        forgot(email);
        String token = tokenIn(onlyMail());
        jdbc.update("UPDATE users SET tokens_valid_after = NOW() + INTERVAL '1 second' WHERE id = ?", userId);
        assertInvalid(token);

        jdbc.update("UPDATE users SET tokens_valid_after = NULL, status = 'BLOCKED' WHERE id = ?", userId);
        assertInvalid(token);

        reset(mailSender);
        assertThat(forgot(email).statusCode()).isEqualTo(202);
        verify(mailSender, after(500).never()).send(any(SimpleMailMessage.class));
    }

    @Test
    void oneLinkUsedTwiceAtOnceSetsOnlyOnePassword() throws Exception {
        forgot(email);
        String token = tokenIn(onlyMail());
        CountDownLatch start = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(2)) {
            Callable<Integer> attempt = () -> {
                start.await();
                return resetWith(token, "NewPass34").statusCode();
            };
            var one = pool.submit(attempt);
            var two = pool.submit(attempt);
            start.countDown();
            assertThat(List.of(one.get(), two.get())).containsExactlyInAnyOrder(200, 400);
        }
    }

    @Test
    void theFourthRequestForAnAddressIsRefusedWhetherOrNotItExists() {
        for (String address : List.of(email, "nobody.limit@example.com")) {
            for (int i = 1; i <= 3; i++) {
                forgotFrom("198.51.100." + i, address).then().statusCode(202);
            }
            // Another device, or another way to write the address, does not get around it.
            forgotFrom("198.51.100.4", address.toUpperCase()).then()
                    .statusCode(429).body("error", equalTo("TOO_MANY_REQUESTS"));
            redis.delete(redis.keys(AuthRedisSecurityStore.PASSWORD_RESET_PREFIX + "ip:198.51.100.*"));
        }
        String key = redis.keys(AuthRedisSecurityStore.PASSWORD_RESET_PREFIX + "email:*").iterator().next();
        assertThat(key).doesNotContain("@");
        assertThat(redis.getExpire(key)).isBetween(1L, 900L);
    }

    @Test
    void theFourthRequestFromOneDeviceIsRefusedEvenWithAMadeUpForwardedAddress() {
        for (int i = 1; i <= 3; i++) {
            forgotFrom("1.2.3." + i + ", 198.51.100.77, 172.18.0.5", "ip" + i + "@example.com").then().statusCode(202);
        }
        forgotFrom("1.2.3.4, 198.51.100.77, 172.18.0.5", "ip4@example.com").then().statusCode(429);
        forgotFrom("198.51.100.78, 172.18.0.5", "ip4@example.com").then().statusCode(202);
    }

    @Test
    void anAccountMadeWithGoogleCanSetItsFirstPassword() {
        jdbc.update("UPDATE users SET google_sub = ?, has_password = FALSE WHERE id = ?", "g-" + person, userId);
        forgot(email);

        SimpleMailMessage mail = onlyMail();
        assertThat(mail.getSubject()).isEqualTo("Set a password for CircleUp");
        assertThat(mail.getText()).contains("You sign in to CircleUp with Google");
        assertThat(resetWith(tokenIn(mail), "NewPass34").statusCode()).isEqualTo(200);
        assertThat(login("NewPass34").statusCode()).isEqualTo(200);
        assertThat(users.findById(userId).orElseThrow().isHasPassword()).isTrue();
        assertThat(users.findById(userId).orElseThrow().getGoogleSub()).isEqualTo("g-" + person);
    }

    @Test
    void migrationMarksOnlyAccountsMadeWithGoogle() {
        var flyway = Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .schemas("reset_upgrade");
        flyway.target("4").load().migrate();
        String insert = "INSERT INTO reset_upgrade.users (name, email, phone, password_hash, date_of_birth, region, "
                + "google_sub, tokens_valid_after) VALUES ('U', ?, ?, 'x', DATE '2000-01-01', 'in-south', ?, ";
        jdbc.update(insert + "NULL)", "password@example.com", "1", null);
        jdbc.update(insert + "NULL)", "google@example.com", "2", "sub-made");
        jdbc.update(insert + "NOW())", "linked@example.com", "3", "sub-linked");

        flyway.target("latest").load().migrate();

        assertThat(jdbc.queryForList("SELECT email FROM reset_upgrade.users WHERE NOT has_password", String.class))
                .containsExactly("google@example.com");
    }

    private Response forgot(String address) {
        return forgotFrom(ip, address);
    }

    private Response forgotFrom(String forwardedFor, String address) {
        return given().contentType(ContentType.JSON).header("X-Forwarded-For", forwardedFor)
                .body("{\"email\":\"" + address + "\"}").post("/api/v1/auth/password/forgot");
    }

    private Response resetWith(String token, String password) {
        return post("/api/v1/auth/password/reset",
                "{\"token\":\"" + token + "\",\"newPassword\":\"" + password + "\"}");
    }

    private Response login(String password) {
        return post("/api/v1/auth/login", "{\"email\":\"" + email + "\",\"password\":\"" + password + "\"}");
    }

    private Response post(String path, String body) {
        return given().contentType(ContentType.JSON).body(body).post(path);
    }

    private void assertInvalid(String token) {
        resetWith(token, "NewPass34").then().statusCode(400).body("error", equalTo("INVALID_OR_EXPIRED_TOKEN"));
    }

    private SimpleMailMessage onlyMail() {
        ArgumentCaptor<SimpleMailMessage> sent = ArgumentCaptor.forClass(SimpleMailMessage.class);
        verify(mailSender, timeout(5000)).send(sent.capture());
        return sent.getValue();
    }

    private static String tokenIn(SimpleMailMessage mail) {
        Matcher link = LINK.matcher(mail.getText());
        assertThat(link.find()).isTrue();
        assertThat(link.group(1)).hasSizeGreaterThanOrEqualTo(43); // 32 bytes
        return link.group(1);
    }
}
