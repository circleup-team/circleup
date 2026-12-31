package com.circleup.chat.slowmode;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

/**
 * Persisted message stacked when a member sends during slow mode (#13), waiting to be released one
 * by one as each cooldown slot opens.
 */
@Entity
@Table(name = "chat_slow_mode_queue")
public class SlowModeQueueEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Column(name = "group_id", nullable = false, updatable = false)
    private UUID groupId;

    @Column(name = "sender_id", nullable = false, updatable = false)
    private UUID senderId;

    @Column(name = "org_id", length = 120)
    private String orgId;

    @Column(name = "region", length = 120)
    private String region;

    @Column(name = "body", columnDefinition = "TEXT")
    private String body;

    @Column(name = "reply_to_id")
    private UUID replyToId;

    @Column(name = "attachment_id")
    private UUID attachmentId;

    @Column(name = "attachment_kind", length = 16)
    private String attachmentKind;

    @Column(name = "attachment_file_name", length = 255)
    private String attachmentFileName;

    @Column(name = "attachment_content_type", length = 128)
    private String attachmentContentType;

    @Column(name = "attachment_size_bytes")
    private Long attachmentSizeBytes;

    @Column(name = "attachment_duration_ms")
    private Integer attachmentDurationMs;

    @Column(name = "attachment_view_once", nullable = false)
    private boolean attachmentViewOnce;

    @Column(name = "e2ee_version")
    private Integer e2eeVersion;

    @Column(name = "e2ee_epoch")
    private Long e2eeEpoch;

    @Column(name = "e2ee_ciphertext", columnDefinition = "TEXT")
    private String e2eeCiphertext;

    @Column(name = "e2ee_sender_device_id")
    private UUID e2eeSenderDeviceId;

    @Column(name = "scheduled_release_at", nullable = false)
    private Instant scheduledReleaseAt;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 24)
    private SlowModeQueueStatus status = SlowModeQueueStatus.PENDING;

    @Column(name = "failure_reason", columnDefinition = "TEXT")
    private String failureReason;

    @Column(name = "released_message_id")
    private UUID releasedMessageId;

    protected SlowModeQueueEntity() {
    }

    public SlowModeQueueEntity(
            UUID groupId,
            UUID senderId,
            String orgId,
            String region,
            String body,
            UUID replyToId,
            UUID attachmentId,
            String attachmentKind,
            String attachmentFileName,
            String attachmentContentType,
            Long attachmentSizeBytes,
            Integer attachmentDurationMs,
            Instant scheduledReleaseAt,
            Instant createdAt
    ) {
        this(
                groupId, senderId, orgId, region, body, replyToId, attachmentId,
                attachmentKind, attachmentFileName, attachmentContentType,
                attachmentSizeBytes, attachmentDurationMs, false, scheduledReleaseAt, createdAt
        );
    }

    public SlowModeQueueEntity(
            UUID groupId,
            UUID senderId,
            String orgId,
            String region,
            String body,
            UUID replyToId,
            UUID attachmentId,
            String attachmentKind,
            String attachmentFileName,
            String attachmentContentType,
            Long attachmentSizeBytes,
            Integer attachmentDurationMs,
            boolean attachmentViewOnce,
            Instant scheduledReleaseAt,
            Instant createdAt
    ) {
        this.groupId = groupId;
        this.senderId = senderId;
        this.orgId = orgId;
        this.region = region;
        this.body = body;
        this.replyToId = replyToId;
        this.attachmentId = attachmentId;
        this.attachmentKind = attachmentKind;
        this.attachmentFileName = attachmentFileName;
        this.attachmentContentType = attachmentContentType;
        this.attachmentSizeBytes = attachmentSizeBytes;
        this.attachmentDurationMs = attachmentDurationMs;
        this.attachmentViewOnce = attachmentViewOnce;
        this.scheduledReleaseAt = scheduledReleaseAt;
        this.createdAt = createdAt;
        this.status = SlowModeQueueStatus.PENDING;
    }

    public UUID getId() {
        return id;
    }

    public UUID getGroupId() {
        return groupId;
    }

    public UUID getSenderId() {
        return senderId;
    }

    public String getOrgId() {
        return orgId;
    }

    public String getRegion() {
        return region;
    }

    public String getBody() {
        return body;
    }

    public UUID getReplyToId() {
        return replyToId;
    }

    public UUID getAttachmentId() {
        return attachmentId;
    }

    public String getAttachmentKind() {
        return attachmentKind;
    }

    public String getAttachmentFileName() {
        return attachmentFileName;
    }

    public String getAttachmentContentType() {
        return attachmentContentType;
    }

    public Long getAttachmentSizeBytes() {
        return attachmentSizeBytes;
    }

    public Integer getAttachmentDurationMs() {
        return attachmentDurationMs;
    }

    public boolean isAttachmentViewOnce() {
        return attachmentViewOnce;
    }

    public void setE2eePayload(Integer version, Long epoch, String ciphertext, UUID senderDeviceId) {
        this.e2eeVersion = version;
        this.e2eeEpoch = epoch;
        this.e2eeCiphertext = ciphertext;
        this.e2eeSenderDeviceId = senderDeviceId;
    }

    public Integer getE2eeVersion() {
        return e2eeVersion;
    }

    public Long getE2eeEpoch() {
        return e2eeEpoch;
    }

    public String getE2eeCiphertext() {
        return e2eeCiphertext;
    }

    public UUID getE2eeSenderDeviceId() {
        return e2eeSenderDeviceId;
    }

    public Instant getScheduledReleaseAt() {
        return scheduledReleaseAt;
    }

    public void setScheduledReleaseAt(Instant scheduledReleaseAt) {
        this.scheduledReleaseAt = scheduledReleaseAt;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public SlowModeQueueStatus getStatus() {
        return status;
    }

    public void markReleased(UUID releasedMessageId) {
        this.status = SlowModeQueueStatus.RELEASED;
        this.releasedMessageId = releasedMessageId;
    }

    public void markCancelled(String reason) {
        this.status = SlowModeQueueStatus.CANCELLED;
        this.failureReason = reason;
    }

    public void markFailed(String reason) {
        this.status = SlowModeQueueStatus.FAILED;
        this.failureReason = reason;
    }

    public String getFailureReason() {
        return failureReason;
    }

    public UUID getReleasedMessageId() {
        return releasedMessageId;
    }
}
