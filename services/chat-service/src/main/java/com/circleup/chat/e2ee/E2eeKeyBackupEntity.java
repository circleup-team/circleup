package com.circleup.chat.e2ee;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

/** Passphrase-encrypted key backup blob stored opaquely on the server. */
@Entity
@Table(name = "e2ee_key_backups")
public class E2eeKeyBackupEntity {

    @Id
    @Column(name = "user_id", nullable = false, updatable = false)
    private UUID userId;

    @Column(name = "kdf", nullable = false, length = 32)
    private String kdf;

    @Column(name = "iterations", nullable = false)
    private int iterations;

    @Column(name = "salt_b64", nullable = false, columnDefinition = "TEXT")
    private String saltB64;

    @Column(name = "iv_b64", nullable = false, columnDefinition = "TEXT")
    private String ivB64;

    @Column(name = "ciphertext_b64", nullable = false, columnDefinition = "TEXT")
    private String ciphertextB64;

    @Column(name = "version", nullable = false)
    private int version = 1;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected E2eeKeyBackupEntity() {
    }

    public E2eeKeyBackupEntity(
            UUID userId,
            String kdf,
            int iterations,
            String saltB64,
            String ivB64,
            String ciphertextB64,
            int version,
            Instant updatedAt
    ) {
        this.userId = userId;
        this.kdf = kdf;
        this.iterations = iterations;
        this.saltB64 = saltB64;
        this.ivB64 = ivB64;
        this.ciphertextB64 = ciphertextB64;
        this.version = version;
        this.updatedAt = updatedAt;
    }

    public void update(String kdf, int iterations, String saltB64, String ivB64, String ciphertextB64, Instant now) {
        this.kdf = kdf;
        this.iterations = iterations;
        this.saltB64 = saltB64;
        this.ivB64 = ivB64;
        this.ciphertextB64 = ciphertextB64;
        this.version = this.version + 1;
        this.updatedAt = now;
    }

    public UUID getUserId() {
        return userId;
    }

    public String getKdf() {
        return kdf;
    }

    public int getIterations() {
        return iterations;
    }

    public String getSaltB64() {
        return saltB64;
    }

    public String getIvB64() {
        return ivB64;
    }

    public String getCiphertextB64() {
        return ciphertextB64;
    }

    public int getVersion() {
        return version;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }
}
