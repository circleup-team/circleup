package com.circleup.chat.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.Mockito.when;

import com.circleup.chat.e2ee.E2eeDtos.ClaimKeyPackagesRequest;
import com.circleup.chat.e2ee.E2eeDtos.ClaimedKeyPackageDto;
import com.circleup.chat.e2ee.E2eeDtos.DeviceDto;
import com.circleup.chat.e2ee.E2eeDtos.KeyBackupDto;
import com.circleup.chat.e2ee.E2eeDtos.KeyBackupRequest;
import com.circleup.chat.e2ee.E2eeDtos.KeyPackageUploadRequest;
import com.circleup.chat.e2ee.E2eeDtos.PublishCommitRequest;
import com.circleup.chat.e2ee.E2eeDtos.RegisterDeviceRequest;
import com.circleup.chat.e2ee.E2eeDtos.WelcomeInput;
import com.circleup.chat.e2ee.E2eeService;
import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.grpc.client.GroupServiceClient.ChatMemberAccessSnapshot;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.messages.SendMessageRequest;
import com.circleup.common.security.CurrentUser;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * Verifies Flyway V15 ({@code e2ee_*}, ciphertext CHECK constraints), atomic KeyPackage claiming,
 * epoch conflict checks, recovery backup versioning, and encrypted message storage on real Postgres.
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {
                "circleup.chat.group-service.enabled=false",
                "circleup.grpc.enabled=false",
                "circleup.chat.slowmode.poll-interval-ms=600000"
        })
@Testcontainers(disabledWithoutDocker = true)
class E2eeIntegrationTest {

    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID ALICE_ID = UUID.randomUUID();
    private static final UUID BOB_ID = UUID.randomUUID();
    private static final CurrentUser ALICE = new CurrentUser(ALICE_ID, "USER", "IN-KL", "org-1");

    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:16-alpine");

    @Container
    static final GenericContainer<?> REDIS = new GenericContainer<>("redis:7-alpine").withExposedPorts(6379);

    @DynamicPropertySource
    static void containerProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
    }

    @MockitoBean
    private GroupServiceClient groups;

    @Autowired
    private E2eeService e2eeService;

    @Autowired
    private MessageService messageService;

    @Autowired
    private StringRedisTemplate redisTemplate;

    @BeforeEach
    void resetState() {
        redisTemplate.execute((RedisCallback<Void>) connection -> {
            connection.serverCommands().flushDb();
            return null;
        });
        when(groups.isMember(GROUP, ALICE_ID)).thenReturn(true);
        when(groups.isMember(GROUP, BOB_ID)).thenReturn(true);
        when(groups.memberIds(GROUP)).thenReturn(List.of(ALICE_ID, BOB_ID));
        when(groups.chatMemberAccess(GROUP, ALICE_ID)).thenReturn(Optional.of(
                new ChatMemberAccessSnapshot(true, "OWNER", false, null, "EVERYONE",
                        true, true, true, true, 0, false)));
    }

    @Test
    void persistsDevicesKeyPackagesCommitsBackupsAndCiphertextMessages() {
        DeviceDto aliceDev = e2eeService.registerDevice(ALICE_ID, new RegisterDeviceRequest(null, "Alice Laptop", "alice-pub"));
        DeviceDto bobDev = e2eeService.registerDevice(BOB_ID, new RegisterDeviceRequest(null, "Bob Phone", "bob-pub"));

        e2eeService.uploadKeyPackages(BOB_ID, bobDev.deviceId(), new KeyPackageUploadRequest(1, List.of("kp-1", "kp-2")));
        assertThat(e2eeService.keyPackageCount(BOB_ID, bobDev.deviceId()).unclaimedCount()).isEqualTo(2L);

        List<ClaimedKeyPackageDto> claimed = e2eeService.claimGroupKeyPackages(
                ALICE_ID, GROUP, new ClaimKeyPackagesRequest(List.of(BOB_ID)));
        assertThat(claimed).hasSize(1);
        assertThat(claimed.getFirst().keyPackageB64()).isIn("kp-1", "kp-2");
        assertThat(e2eeService.keyPackageCount(BOB_ID, bobDev.deviceId()).unclaimedCount()).isEqualTo(1L);

        var published = e2eeService.publishCommit(ALICE_ID, GROUP, new PublishCommitRequest(
                aliceDev.deviceId(), 0L, 1L, "commit-1",
                List.of(new WelcomeInput(bobDev.deviceId(), "welcome-bob"))));
        assertThat(published.commit().seq()).isPositive();
        assertThat(published.welcomes()).hasSize(1);

        assertThat(catchThrowableOfType(ChatException.class,
                () -> e2eeService.publishCommit(ALICE_ID, GROUP, new PublishCommitRequest(
                        aliceDev.deviceId(), 0L, 2L, "stale-commit", List.of())))
                .getReason()).isEqualTo(Reason.CONFLICT);

        assertThat(e2eeService.getGroupEvents(BOB_ID, GROUP, bobDev.deviceId(), 0L))
                .extracting("kind")
                .containsExactly("COMMIT", "WELCOME");

        KeyBackupDto backup1 = e2eeService.saveBackup(ALICE_ID,
                new KeyBackupRequest("PBKDF2-SHA256", 600000, "salt1", "iv1", "cipher1"));
        assertThat(backup1.version()).isEqualTo(1);
        KeyBackupDto backup2 = e2eeService.saveBackup(ALICE_ID,
                new KeyBackupRequest("PBKDF2-SHA256", 600000, "salt2", "iv2", "cipher2"));
        assertThat(backup2.version()).isEqualTo(2);
        assertThat(e2eeService.getBackup(ALICE_ID).ciphertextB64()).isEqualTo("cipher2");

        MessageDto sent = messageService.sendEncrypted(ALICE, GROUP, new SendMessageRequest(
                null, UUID.randomUUID(), null, null, 1, 1L, "mls-app-ciphertext", aliceDev.deviceId())).message();
        assertThat(sent.body()).isNull();
        assertThat(sent.e2eeCiphertext()).isEqualTo("mls-app-ciphertext");
        assertThat(messageService.search(BOB_ID, GROUP, "mls", null, 10).items()).isEmpty();

        MessageDto deleted = messageService.delete(ALICE_ID, GROUP, sent.messageId());
        assertThat(deleted.e2eeCiphertext()).isNull();
        assertThat(deleted.e2eeVersion()).isNull();
    }
}
