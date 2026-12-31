package com.circleup.chat.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.chat.e2ee.E2eeDeviceEntity;
import com.circleup.chat.e2ee.E2eeDeviceRepository;
import com.circleup.chat.e2ee.E2eeDtos.KeyBackupRequest;
import com.circleup.chat.e2ee.E2eeGroupMessageRepository;
import com.circleup.chat.e2ee.E2eeKeyBackupRepository;
import com.circleup.chat.e2ee.E2eeKeyPackageRepository;
import com.circleup.chat.e2ee.E2eeService;
import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.live.ChatEventPublisher;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.messages.AttachmentRequest;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageEntity;
import com.circleup.chat.messages.MessageRepository;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.messages.MessageType;
import com.circleup.chat.messages.SendMessageRequest;
import com.circleup.chat.messages.SendRateLimiter;
import com.circleup.chat.notify.OfflineMemberNotifier;
import com.circleup.chat.reads.ChatReadStore;
import com.circleup.chat.rules.ChatRuleService;
import com.circleup.chat.rules.EffectiveChatRules;
import com.circleup.common.security.CurrentUser;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

class E2eeServiceAndMessageTest {

    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID USER_ID = UUID.randomUUID();
    private static final UUID DEVICE_ID = UUID.randomUUID();
    private static final CurrentUser USER = new CurrentUser(USER_ID, "USER", "IN-KL", "org-1");
    private static final Instant NOW = Instant.parse("2026-12-31T08:00:00Z");

    @Test
    void rejectsWeakBackupIterationsAndPlaintextBodyOnEncryptedSend() {
        E2eeDeviceRepository devices = mock(E2eeDeviceRepository.class);
        E2eeService e2eeService = new E2eeService(
                devices,
                mock(E2eeKeyPackageRepository.class),
                mock(E2eeKeyBackupRepository.class),
                mock(E2eeGroupMessageRepository.class),
                new MembershipGuard(mock(GroupServiceClient.class)),
                mock(ChatEventPublisher.class),
                Clock.fixed(NOW, ZoneOffset.UTC)
        );
        assertThat(catchThrowableOfType(ChatException.class,
                () -> e2eeService.saveBackup(USER_ID, new KeyBackupRequest("PBKDF2-SHA256", 1000, "s", "i", "c")))
                .getReason()).isEqualTo(Reason.BAD_REQUEST);

        MessageRepository repo = mock(MessageRepository.class);
        GroupServiceClient groups = mock(GroupServiceClient.class);
        ChatRuleService rules = mock(ChatRuleService.class);
        SendRateLimiter rateLimiter = mock(SendRateLimiter.class);
        MessageService messages = new MessageService(
                repo, new MembershipGuard(groups), rules, rateLimiter,
                mock(ChatReadStore.class), mock(ChatEventPublisher.class), mock(OfflineMemberNotifier.class),
                Clock.fixed(NOW, ZoneOffset.UTC)
        );
        messages.setE2eeService(e2eeService);
        when(groups.isMember(GROUP, USER_ID)).thenReturn(true);
        when(rules.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveChatRules(true, 2000, 30));
        when(rateLimiter.tryAcquire(any(), any(), anyInt())).thenReturn(true);
        when(devices.findByDeviceIdAndUserIdAndRevokedAtIsNull(DEVICE_ID, USER_ID))
                .thenReturn(Optional.of(new E2eeDeviceEntity(DEVICE_ID, USER_ID, "Laptop", "pub", NOW)));
        when(repo.saveAndFlush(any())).thenAnswer(inv -> {
            MessageEntity e = inv.getArgument(0);
            ReflectionTestUtils.setField(e, "id", UUID.randomUUID());
            return e;
        });

        // Plaintext body MUST be rejected.
        assertThat(catchThrowableOfType(ChatException.class,
                () -> messages.sendEncrypted(USER, GROUP, new SendMessageRequest(
                        "oops plaintext", null, null, null, 1, 1L, "ciphertext-b64", DEVICE_ID)))
                .getReason()).isEqualTo(Reason.BAD_REQUEST);
        verify(repo, never()).saveAndFlush(any());

        // Forward must be rejected for encrypted messages.
        UUID attId = UUID.randomUUID();
        MessageDto stored = messages.sendEncrypted(USER, GROUP, new SendMessageRequest(
                null,
                UUID.randomUUID(),
                null,
                new AttachmentRequest(attId, "IMAGE", "passport.jpg", "image/jpeg", 4096L, null, false),
                1,
                2L,
                "mls-ciphertext-b64",
                DEVICE_ID
        )).message();

        assertThat(stored.body()).isNull();
        assertThat(stored.type()).isEqualTo(MessageType.PHOTO);
        assertThat(stored.e2eeVersion()).isEqualTo(1);
        assertThat(stored.e2eeEpoch()).isEqualTo(2L);
        assertThat(stored.e2eeCiphertext()).isEqualTo("mls-ciphertext-b64");
        assertThat(stored.attachment().fileName()).isEqualTo("encrypted.bin");
        assertThat(stored.attachment().contentType()).isEqualTo("application/octet-stream");
    }
}
