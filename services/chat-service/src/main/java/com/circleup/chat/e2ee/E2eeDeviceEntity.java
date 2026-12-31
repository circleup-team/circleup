package com.circleup.chat.e2ee;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

/** An active or revoked MLS client device owned by a user. */
@Entity
@Table(name = "e2ee_devices")
public class E2eeDeviceEntity {

    @Id
    @Column(name = "device_id", nullable = false, updatable = false)
    private UUID deviceId;

    @Column(name = "user_id", nullable = false, updatable = false)
    private UUID userId;

    @Column(name = "label", length = 100)
    private String label;

    @Column(name = "signature_public_key", nullable = false, columnDefinition = "TEXT")
    private String signaturePublicKey;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "last_seen_at", nullable = false)
    private Instant lastSeenAt;

    @Column(name = "revoked_at")
    private Instant revokedAt;

    protected E2eeDeviceEntity() {
    }

    public E2eeDeviceEntity(UUID deviceId, UUID userId, String label, String signaturePublicKey, Instant now) {
        this.deviceId = deviceId;
        this.userId = userId;
        this.label = label;
        this.signaturePublicKey = signaturePublicKey;
        this.createdAt = now;
        this.lastSeenAt = now;
    }

    public void touch(String label, String signaturePublicKey, Instant now) {
        if (label != null && !label.isBlank()) {
            this.label = label;
        }
        if (signaturePublicKey != null && !signaturePublicKey.isBlank()) {
            this.signaturePublicKey = signaturePublicKey;
        }
        this.lastSeenAt = now;
        this.revokedAt = null;
    }

    public void revoke(Instant now) {
        this.revokedAt = now;
    }

    public UUID getDeviceId() {
        return deviceId;
    }

    public UUID getUserId() {
        return userId;
    }

    public String getLabel() {
        return label;
    }

    public String getSignaturePublicKey() {
        return signaturePublicKey;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getLastSeenAt() {
        return lastSeenAt;
    }

    public Instant getRevokedAt() {
        return revokedAt;
    }

    public boolean isRevoked() {
        return revokedAt != null;
    }
}
