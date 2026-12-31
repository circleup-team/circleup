package com.circleup.chat.e2ee;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

/** A single-use MLS KeyPackage published by one device. */
@Entity
@Table(name = "e2ee_key_packages")
public class E2eeKeyPackageEntity {

    @Id
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Column(name = "user_id", nullable = false, updatable = false)
    private UUID userId;

    @Column(name = "device_id", nullable = false, updatable = false)
    private UUID deviceId;

    @Column(name = "ciphersuite", nullable = false, updatable = false)
    private int ciphersuite;

    @Column(name = "key_package_b64", nullable = false, columnDefinition = "TEXT")
    private String keyPackageB64;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "claimed_at")
    private Instant claimedAt;

    protected E2eeKeyPackageEntity() {
    }

    public E2eeKeyPackageEntity(UUID id, UUID userId, UUID deviceId, int ciphersuite, String keyPackageB64, Instant createdAt) {
        this.id = id;
        this.userId = userId;
        this.deviceId = deviceId;
        this.ciphersuite = ciphersuite;
        this.keyPackageB64 = keyPackageB64;
        this.createdAt = createdAt;
    }

    public UUID getId() {
        return id;
    }

    public UUID getUserId() {
        return userId;
    }

    public UUID getDeviceId() {
        return deviceId;
    }

    public int getCiphersuite() {
        return ciphersuite;
    }

    public String getKeyPackageB64() {
        return keyPackageB64;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getClaimedAt() {
        return claimedAt;
    }

    public void markClaimed(Instant now) {
        this.claimedAt = now;
    }
}
