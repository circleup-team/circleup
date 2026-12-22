package com.circleup.auth.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.circleup.auth.dto.ChangePasswordRequest;
import com.circleup.auth.dto.LoginRequest;
import com.circleup.auth.dto.RefreshTokenRequest;
import com.circleup.auth.dto.RegisterRequest;
import com.circleup.auth.dto.UpdateProfileRequest;
import com.circleup.auth.dto.UpdateUserRoleRequest;
import com.circleup.auth.dto.UpdateUserStatusRequest;
import com.circleup.auth.entity.UserRole;
import com.circleup.auth.entity.UserStatus;

import com.circleup.auth.exception.AuthUnauthorizedException;
import com.circleup.auth.repository.AuthAuditLogRepository;
import com.circleup.auth.repository.UserRepository;
import com.circleup.auth.service.AuthService;
import com.circleup.auth.service.UserProfileCache;
import com.circleup.auth.service.UserService;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.time.LocalDate;
import java.util.Base64;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.data.redis.core.StringRedisTemplate;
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
class UserProfileAndAdminIntegrationTest extends com.circleup.auth.grpc.AuthHttpsFixture {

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
        registry.add("circleup.auth.jwt.key-id", () -> "c08-it-kid");
        registry.add("circleup.auth.jwt.private-key-pem", () -> toPem("PRIVATE KEY", TEST_RSA_PAIR.getPrivate().getEncoded()));
        registry.add("circleup.auth.jwt.public-key-pem", () -> toPem("PUBLIC KEY", TEST_RSA_PAIR.getPublic().getEncoded()));
    }

    @Autowired
    private AuthService authService;

    @Autowired
    private UserService userService;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private AuthAuditLogRepository auditLogRepository;

    @Autowired
    private StringRedisTemplate redisTemplate;

    @BeforeEach
    void resetState() {
        auditLogRepository.deleteAll();
        userRepository.deleteAll();
        var keys = redisTemplate.keys("auth:*");
        if (keys != null && !keys.isEmpty()) {
            redisTemplate.delete(keys);
        }
    }

    @Test
    void verifiesProfileCachePasswordRevocationBlockUnblockRoleChangeAndAudit() {
        var admin = authService.register(new RegisterRequest(
                "Admin User", "admin.c08@example.com", "+919877710001", "Password1",
                LocalDate.of(1995, 1, 1), "in-south", null));
        var member = authService.register(new RegisterRequest(
                "Member User", "member.c08@example.com", "+919877710002", "Password1",
                LocalDate.of(2000, 5, 10), "in-south", "org-c08"));

        UUID adminId = admin.user().id();
        var actor = userRepository.findById(adminId).orElseThrow();
        actor.setRole(UserRole.ADMIN);
        userRepository.saveAndFlush(actor);
        UUID memberId = member.user().id();
        String cacheKey = UserProfileCache.cacheKey(memberId);

        // 1. Profile read populates Redis auth:user:{id}
        var profile = userService.getMyProfile(memberId);
        assertThat(profile.name()).isEqualTo("Member User");
        assertThat(redisTemplate.hasKey(cacheKey)).isTrue();
        assertThat(redisTemplate.opsForValue().get(cacheKey)).doesNotContain("passwordHash");

        // 2. Profile update persists and invalidates cache after commit
        var updated = userService.updateMyProfile(memberId, new UpdateProfileRequest(
                "Member Renamed", "member.c08@example.com", "+919877710002", "https://cdn.example.com/m.png"));
        assertThat(updated.name()).isEqualTo("Member Renamed");
        assertThat(redisTemplate.hasKey(cacheKey)).isFalse();

        // 3. Password change revokes prior refresh token and invalidates old password
        userService.changePassword(memberId, "Bearer " + member.accessToken(),
                new ChangePasswordRequest("Password1", "NewPass2"));
        assertThatThrownBy(() -> authService.login(new LoginRequest("member.c08@example.com", "Password1")))
                .isInstanceOf(AuthUnauthorizedException.class);
        assertThatThrownBy(() -> authService.refresh(new RefreshTokenRequest(member.refreshToken())))
                .isInstanceOf(AuthUnauthorizedException.class);

        var relogin = authService.login(new LoginRequest("member.c08@example.com", "NewPass2"));

        // 4. Blocking revokes refresh token & sets tokens_valid_after; old access token stays invalid after unblock
        userService.updateUserStatus(adminId, memberId.toString(), new UpdateUserStatusRequest(UserStatus.BLOCKED));
        assertThatThrownBy(() -> authService.refresh(new RefreshTokenRequest(relogin.refreshToken())))
                .isInstanceOf(AuthUnauthorizedException.class);
        assertThatThrownBy(() -> authService.verifyToken("Bearer " + relogin.accessToken(), null, null))
                .isInstanceOf(com.circleup.auth.exception.AccountBlockedException.class);

        userService.updateUserStatus(adminId, memberId.toString(), new UpdateUserStatusRequest(UserStatus.ACTIVE));
        assertThatThrownBy(() -> authService.refresh(new RefreshTokenRequest(relogin.refreshToken())))
                .isInstanceOf(AuthUnauthorizedException.class);

        assertThatThrownBy(() -> authService.verifyToken("Bearer " + relogin.accessToken(), null, null))
                .isInstanceOf(AuthUnauthorizedException.class);
        var fresh = authService.login(new LoginRequest("member.c08@example.com", "NewPass2"));
        assertThat(authService.verifyToken("Bearer " + fresh.accessToken(), null, null).userId()).isEqualTo(memberId);

        // 5. Role change persists, revokes prior sessions, and writes audit_log entries
        var promoted = userService.updateUserRole(adminId, memberId.toString(), new UpdateUserRoleRequest(UserRole.ADMIN));
        assertThatThrownBy(() -> authService.verifyToken("Bearer " + fresh.accessToken(), null, null))
                .isInstanceOf(AuthUnauthorizedException.class);
        assertThat(promoted.role()).isEqualTo(UserRole.ADMIN);
        assertThat(auditLogRepository.findAll()).hasSize(3);

        // 6. Search and admin pagination return expected DTO contracts
        assertThat(userService.searchUser("member.c08@example.com", null).name()).isEqualTo("Member Renamed");
        assertThat(userService.listUsers("Renamed", 0, 20).total()).isEqualTo(1L);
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
