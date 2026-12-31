package com.circleup.chat.e2ee;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import org.hibernate.annotations.Generated;
import org.hibernate.generator.EventType;

/** Ordered MLS control-plane message (COMMIT broadcast or WELCOME to one target device). */
@Entity
@Table(name = "e2ee_group_messages")
public class E2eeGroupMessageEntity {

    @Id
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Column(name = "group_id", nullable = false, updatable = false)
    private UUID groupId;

    @Generated(event = EventType.INSERT)
    @Column(name = "seq", nullable = false, insertable = false, updatable = false)
    private long seq;

    @Column(name = "kind", nullable = false, length = 16)
    private String kind;

    @Column(name = "epoch", nullable = false)
    private long epoch;

    @Column(name = "sender_user_id", nullable = false)
    private UUID senderUserId;

    @Column(name = "sender_device_id", nullable = false)
    private UUID senderDeviceId;

    @Column(name = "target_device_id")
    private UUID targetDeviceId;

    @Column(name = "payload_b64", nullable = false, columnDefinition = "TEXT")
    private String payloadB64;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    protected E2eeGroupMessageEntity() {
    }

    public E2eeGroupMessageEntity(
            UUID id,
            UUID groupId,
            String kind,
            long epoch,
            UUID senderUserId,
            UUID senderDeviceId,
            UUID targetDeviceId,
            String payloadB64,
            Instant createdAt
    ) {
        this.id = id;
        this.groupId = groupId;
        this.kind = kind;
        this.epoch = epoch;
        this.senderUserId = senderUserId;
        this.senderDeviceId = senderDeviceId;
        this.targetDeviceId = targetDeviceId;
        this.payloadB64 = payloadB64;
        this.createdAt = createdAt;
    }

    public UUID getId() {
        return id;
    }

    public UUID getGroupId() {
        return groupId;
    }

    public long getSeq() {
        return seq;
    }

    public String getKind() {
        return kind;
    }

    public long getEpoch() {
        return epoch;
    }

    public UUID getSenderUserId() {
        return senderUserId;
    }

    public UUID getSenderDeviceId() {
        return senderDeviceId;
    }

    public UUID getTargetDeviceId() {
        return targetDeviceId;
    }

    public String getPayloadB64() {
        return payloadB64;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }
}
