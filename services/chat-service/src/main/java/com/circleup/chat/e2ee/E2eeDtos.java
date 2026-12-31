package com.circleup.chat.e2ee;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class E2eeDtos {

    private E2eeDtos() {
    }

    public record RegisterDeviceRequest(UUID deviceId, String label, String signaturePublicKey) {
    }

    public record DeviceDto(
            UUID deviceId,
            UUID userId,
            String label,
            String signaturePublicKey,
            Instant createdAt,
            Instant lastSeenAt
    ) {
        public static DeviceDto from(E2eeDeviceEntity entity) {
            return new DeviceDto(
                    entity.getDeviceId(),
                    entity.getUserId(),
                    entity.getLabel(),
                    entity.getSignaturePublicKey(),
                    entity.getCreatedAt(),
                    entity.getLastSeenAt()
            );
        }
    }

    public record KeyPackageUploadRequest(int ciphersuite, List<String> keyPackagesB64) {
    }

    public record KeyPackageCountDto(UUID deviceId, long unclaimedCount) {
    }

    public record ClaimKeyPackagesRequest(List<UUID> userIds) {
    }

    public record ClaimedKeyPackageDto(
            UUID keyPackageId,
            UUID userId,
            UUID deviceId,
            int ciphersuite,
            String keyPackageB64,
            String signaturePublicKey
    ) {
    }

    public record KeyBackupRequest(
            String kdf,
            int iterations,
            String saltB64,
            String ivB64,
            String ciphertextB64
    ) {
    }

    public record KeyBackupDto(
            UUID userId,
            String kdf,
            int iterations,
            String saltB64,
            String ivB64,
            String ciphertextB64,
            int version,
            Instant updatedAt
    ) {
        public static KeyBackupDto from(E2eeKeyBackupEntity entity) {
            return new KeyBackupDto(
                    entity.getUserId(),
                    entity.getKdf(),
                    entity.getIterations(),
                    entity.getSaltB64(),
                    entity.getIvB64(),
                    entity.getCiphertextB64(),
                    entity.getVersion(),
                    entity.getUpdatedAt()
            );
        }
    }

    public record WelcomeInput(UUID targetDeviceId, String payloadB64) {
    }

    public record PublishCommitRequest(
            UUID senderDeviceId,
            Long expectedCurrentEpoch,
            long epoch,
            String commitPayloadB64,
            List<WelcomeInput> welcomes
    ) {
    }

    public record GroupE2eeEventDto(
            UUID id,
            UUID groupId,
            long seq,
            String kind,
            long epoch,
            UUID senderUserId,
            UUID senderDeviceId,
            UUID targetDeviceId,
            String payloadB64,
            Instant createdAt
    ) {
        public static GroupE2eeEventDto from(E2eeGroupMessageEntity entity) {
            return new GroupE2eeEventDto(
                    entity.getId(),
                    entity.getGroupId(),
                    entity.getSeq(),
                    entity.getKind(),
                    entity.getEpoch(),
                    entity.getSenderUserId(),
                    entity.getSenderDeviceId(),
                    entity.getTargetDeviceId(),
                    entity.getPayloadB64(),
                    entity.getCreatedAt()
            );
        }
    }

    public record PublishCommitResponse(
            GroupE2eeEventDto commit,
            List<GroupE2eeEventDto> welcomes
    ) {
    }
}
