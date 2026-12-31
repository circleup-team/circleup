package com.circleup.chat.e2ee;

import com.circleup.chat.e2ee.E2eeDtos.ClaimKeyPackagesRequest;
import com.circleup.chat.e2ee.E2eeDtos.ClaimedKeyPackageDto;
import com.circleup.chat.e2ee.E2eeDtos.DeviceDto;
import com.circleup.chat.e2ee.E2eeDtos.GroupE2eeEventDto;
import com.circleup.chat.e2ee.E2eeDtos.KeyBackupDto;
import com.circleup.chat.e2ee.E2eeDtos.KeyBackupRequest;
import com.circleup.chat.e2ee.E2eeDtos.KeyPackageCountDto;
import com.circleup.chat.e2ee.E2eeDtos.KeyPackageUploadRequest;
import com.circleup.chat.e2ee.E2eeDtos.PublishCommitRequest;
import com.circleup.chat.e2ee.E2eeDtos.PublishCommitResponse;
import com.circleup.chat.e2ee.E2eeDtos.RegisterDeviceRequest;
import com.circleup.chat.e2ee.E2eeDtos.WelcomeInput;
import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.live.ChatEvent;
import com.circleup.chat.live.ChatEventPublisher;
import com.circleup.chat.membership.MembershipGuard;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Stores opaque public MLS keys, single-use KeyPackages, passphrase-encrypted key backups, and
 * ordered MLS Commit/Welcome frames. Never handles plaintext keys, passphrases, or message content.
 */
@Service
public class E2eeService {

    public static final int MAX_KEY_PACKAGES_PER_UPLOAD = 100;
    public static final int MIN_BACKUP_ITERATIONS = 100_000;
    public static final int MAX_PAYLOAD_CHARS = 512_000;

    private final E2eeDeviceRepository devices;
    private final E2eeKeyPackageRepository keyPackages;
    private final E2eeKeyBackupRepository backups;
    private final E2eeGroupMessageRepository groupMessages;
    private final MembershipGuard membership;
    private final ChatEventPublisher events;
    private final Clock clock;

    public E2eeService(
            E2eeDeviceRepository devices,
            E2eeKeyPackageRepository keyPackages,
            E2eeKeyBackupRepository backups,
            E2eeGroupMessageRepository groupMessages,
            MembershipGuard membership,
            ChatEventPublisher events,
            Clock clock
    ) {
        this.devices = devices;
        this.keyPackages = keyPackages;
        this.backups = backups;
        this.groupMessages = groupMessages;
        this.membership = membership;
        this.events = events;
        this.clock = clock;
    }

    @Transactional
    public DeviceDto registerDevice(UUID userId, RegisterDeviceRequest request) {
        if (request == null || isBlank(request.signaturePublicKey())) {
            throw new ChatException(Reason.BAD_REQUEST, "signaturePublicKey is required");
        }
        String label = request.label() == null ? null : request.label().strip();
        if (label != null && label.length() > 100) {
            label = label.substring(0, 100);
        }
        String pubKey = request.signaturePublicKey().strip();
        if (pubKey.length() > 4096) {
            throw new ChatException(Reason.BAD_REQUEST, "signaturePublicKey is too long");
        }
        Instant now = now();
        UUID deviceId = request.deviceId() == null ? UUID.randomUUID() : request.deviceId();
        Optional<E2eeDeviceEntity> existing = devices.findById(deviceId);
        if (existing.isPresent()) {
            E2eeDeviceEntity entity = existing.get();
            if (!userId.equals(entity.getUserId())) {
                throw new ChatException(Reason.FORBIDDEN, "Device belongs to another user");
            }
            entity.touch(label, pubKey, now);
            return DeviceDto.from(devices.saveAndFlush(entity));
        }
        E2eeDeviceEntity created = new E2eeDeviceEntity(deviceId, userId, label, pubKey, now);
        return DeviceDto.from(devices.saveAndFlush(created));
    }

    public List<DeviceDto> listMyDevices(UUID userId) {
        return devices.findByUserIdAndRevokedAtIsNullOrderByCreatedAtAsc(userId).stream()
                .map(DeviceDto::from)
                .toList();
    }

    public List<DeviceDto> listUserDevices(UUID targetUserId) {
        return devices.findByUserIdAndRevokedAtIsNullOrderByCreatedAtAsc(targetUserId).stream()
                .map(DeviceDto::from)
                .toList();
    }

    @Transactional
    public void revokeDevice(UUID userId, UUID deviceId) {
        E2eeDeviceEntity entity = devices.findByDeviceIdAndUserId(deviceId, userId)
                .orElseThrow(() -> new ChatException(Reason.NOT_FOUND, "Device not found"));
        entity.revoke(now());
        devices.saveAndFlush(entity);
    }

    public void requireActiveOwnedDevice(UUID userId, UUID deviceId) {
        if (deviceId == null) {
            throw new ChatException(Reason.BAD_REQUEST, "senderDeviceId is required for encrypted messages");
        }
        devices.findByDeviceIdAndUserIdAndRevokedAtIsNull(deviceId, userId)
                .orElseThrow(() -> new ChatException(Reason.FORBIDDEN, "Active E2EE device not found for user"));
    }

    @Transactional
    public KeyPackageCountDto uploadKeyPackages(UUID userId, UUID deviceId, KeyPackageUploadRequest request) {
        if (request == null || request.keyPackagesB64() == null || request.keyPackagesB64().isEmpty()) {
            throw new ChatException(Reason.BAD_REQUEST, "keyPackagesB64 must not be empty");
        }
        if (request.keyPackagesB64().size() > MAX_KEY_PACKAGES_PER_UPLOAD) {
            throw new ChatException(Reason.BAD_REQUEST,
                    "At most " + MAX_KEY_PACKAGES_PER_UPLOAD + " key packages per upload");
        }
        requireActiveOwnedDevice(userId, deviceId);
        Instant now = now();
        List<E2eeKeyPackageEntity> batch = new ArrayList<>(request.keyPackagesB64().size());
        for (String kp : request.keyPackagesB64()) {
            if (isBlank(kp) || kp.length() > MAX_PAYLOAD_CHARS) {
                throw new ChatException(Reason.BAD_REQUEST, "Invalid key package payload");
            }
            batch.add(new E2eeKeyPackageEntity(UUID.randomUUID(), userId, deviceId, request.ciphersuite(), kp.strip(), now));
        }
        keyPackages.saveAll(batch);
        keyPackages.flush();
        return new KeyPackageCountDto(deviceId, keyPackages.countByDeviceIdAndClaimedAtIsNull(deviceId));
    }

    public KeyPackageCountDto keyPackageCount(UUID userId, UUID deviceId) {
        requireActiveOwnedDevice(userId, deviceId);
        return new KeyPackageCountDto(deviceId, keyPackages.countByDeviceIdAndClaimedAtIsNull(deviceId));
    }

    @Transactional
    public KeyBackupDto saveBackup(UUID userId, KeyBackupRequest request) {
        if (request == null
                || !"PBKDF2-SHA256".equals(request.kdf())
                || request.iterations() < MIN_BACKUP_ITERATIONS
                || isBlank(request.saltB64())
                || isBlank(request.ivB64())
                || isBlank(request.ciphertextB64())) {
            throw new ChatException(Reason.BAD_REQUEST,
                    "Backup requires PBKDF2-SHA256 with at least " + MIN_BACKUP_ITERATIONS + " iterations and encrypted payload");
        }
        if (request.ciphertextB64().length() > 5_000_000) {
            throw new ChatException(Reason.BAD_REQUEST, "Backup payload is too large");
        }
        Instant now = now();
        Optional<E2eeKeyBackupEntity> existing = backups.findById(userId);
        E2eeKeyBackupEntity entity;
        if (existing.isPresent()) {
            entity = existing.get();
            entity.update(
                    request.kdf(),
                    request.iterations(),
                    request.saltB64().strip(),
                    request.ivB64().strip(),
                    request.ciphertextB64().strip(),
                    now
            );
        } else {
            entity = new E2eeKeyBackupEntity(
                    userId,
                    request.kdf(),
                    request.iterations(),
                    request.saltB64().strip(),
                    request.ivB64().strip(),
                    request.ciphertextB64().strip(),
                    1,
                    now
            );
        }
        return KeyBackupDto.from(backups.saveAndFlush(entity));
    }

    public KeyBackupDto getBackup(UUID userId) {
        return backups.findById(userId)
                .map(KeyBackupDto::from)
                .orElseThrow(() -> new ChatException(Reason.NOT_FOUND, "No recovery backup found"));
    }

    public List<DeviceDto> listGroupDevices(UUID actorId, UUID groupId) {
        List<UUID> memberIds = membership.requireMemberAndList(groupId, actorId);
        if (memberIds.isEmpty()) {
            return List.of();
        }
        return devices.findByUserIdInAndRevokedAtIsNullOrderByCreatedAtAsc(memberIds).stream()
                .map(DeviceDto::from)
                .toList();
    }

    @Transactional
    public List<ClaimedKeyPackageDto> claimGroupKeyPackages(
            UUID actorId,
            UUID groupId,
            ClaimKeyPackagesRequest request
    ) {
        List<UUID> memberIds = membership.requireMemberAndList(groupId, actorId);
        Set<UUID> allowed = new HashSet<>(memberIds);
        List<UUID> targetUsers = (request == null || request.userIds() == null || request.userIds().isEmpty())
                ? memberIds
                : request.userIds().stream().filter(allowed::contains).distinct().toList();
        if (targetUsers.isEmpty()) {
            return List.of();
        }
        Instant now = now();
        List<E2eeDeviceEntity> activeDevices = devices.findByUserIdInAndRevokedAtIsNullOrderByCreatedAtAsc(targetUsers);
        List<ClaimedKeyPackageDto> out = new ArrayList<>();
        for (E2eeDeviceEntity device : activeDevices) {
            Optional<E2eeKeyPackageEntity> next = keyPackages.findNextUnclaimedForUpdate(device.getDeviceId());
            if (next.isPresent()) {
                E2eeKeyPackageEntity pkg = next.get();
                pkg.markClaimed(now);
                keyPackages.saveAndFlush(pkg);
                out.add(new ClaimedKeyPackageDto(
                        pkg.getId(),
                        pkg.getUserId(),
                        pkg.getDeviceId(),
                        pkg.getCiphersuite(),
                        pkg.getKeyPackageB64(),
                        device.getSignaturePublicKey()
                ));
            }
        }
        return out;
    }

    @Transactional
    public PublishCommitResponse publishCommit(UUID actorId, UUID groupId, PublishCommitRequest request) {
        membership.requireMember(groupId, actorId);
        if (request == null || isBlank(request.commitPayloadB64()) || request.commitPayloadB64().length() > MAX_PAYLOAD_CHARS) {
            throw new ChatException(Reason.BAD_REQUEST, "Valid commitPayloadB64 is required");
        }
        requireActiveOwnedDevice(actorId, request.senderDeviceId());

        Optional<Long> latestEpoch = groupMessages.findLatestCommitEpoch(groupId);
        if (request.expectedCurrentEpoch() != null) {
            long actual = latestEpoch.orElse(0L);
            if (actual != request.expectedCurrentEpoch()) {
                throw new ChatException(Reason.CONFLICT, "MLS group epoch changed; refresh and retry");
            }
        }
        Instant now = now();
        E2eeGroupMessageEntity commitEntity = groupMessages.saveAndFlush(new E2eeGroupMessageEntity(
                UUID.randomUUID(),
                groupId,
                "COMMIT",
                request.epoch(),
                actorId,
                request.senderDeviceId(),
                null,
                request.commitPayloadB64().strip(),
                now
        ));
        List<GroupE2eeEventDto> welcomeDtos = new ArrayList<>();
        if (request.welcomes() != null) {
            for (WelcomeInput welcome : request.welcomes()) {
                if (welcome == null || welcome.targetDeviceId() == null || isBlank(welcome.payloadB64())
                        || welcome.payloadB64().length() > MAX_PAYLOAD_CHARS) {
                    throw new ChatException(Reason.BAD_REQUEST, "Invalid welcome payload");
                }
                E2eeGroupMessageEntity savedWelcome = groupMessages.saveAndFlush(new E2eeGroupMessageEntity(
                        UUID.randomUUID(),
                        groupId,
                        "WELCOME",
                        request.epoch(),
                        actorId,
                        request.senderDeviceId(),
                        welcome.targetDeviceId(),
                        welcome.payloadB64().strip(),
                        now
                ));
                welcomeDtos.add(GroupE2eeEventDto.from(savedWelcome));
                events.publish(ChatEvent.e2eeEvent(
                        ChatEvent.E2EE_WELCOME, groupId, actorId, request.epoch(), savedWelcome.getSeq(), welcome.targetDeviceId()));
            }
        }
        GroupE2eeEventDto commitDto = GroupE2eeEventDto.from(commitEntity);
        events.publish(ChatEvent.e2eeEvent(
                ChatEvent.E2EE_COMMIT, groupId, actorId, request.epoch(), commitDto.seq(), null));
        return new PublishCommitResponse(commitDto, welcomeDtos);
    }

    public List<GroupE2eeEventDto> getGroupEvents(UUID actorId, UUID groupId, UUID deviceId, long afterSeq) {
        membership.requireMember(groupId, actorId);
        if (deviceId != null) {
            requireActiveOwnedDevice(actorId, deviceId);
        }
        return groupMessages.findEventsAfter(groupId, Math.max(0L, afterSeq), deviceId).stream()
                .map(GroupE2eeEventDto::from)
                .toList();
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }

    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }
}
