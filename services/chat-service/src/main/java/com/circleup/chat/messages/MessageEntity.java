package com.circleup.chat.messages;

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
 * Row of the {@code messages} table in {@code chat_db}: one chat message in a group.
 */
@Entity
@Table(name = "messages")
public class MessageEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Column(name = "group_id", nullable = false, updatable = false)
    private UUID groupId;

    @Column(name = "sender_id", updatable = false)
    private UUID senderId;

    @Enumerated(EnumType.STRING)
    @Column(name = "type", nullable = false, updatable = false, length = 16)
    private MessageType type;

    @Column(name = "body", columnDefinition = "TEXT")
    private String body;

    @Column(name = "client_message_id", updatable = false)
    private UUID clientMessageId;

    @Column(name = "reply_to_id", updatable = false)
    private UUID replyToId;

    @Column(name = "reference_id", updatable = false)
    private UUID referenceId;

    @Column(name = "attachment_id")
    private UUID attachmentId;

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

    @Column(name = "call_video", updatable = false)
    private Boolean callVideo;

    @Enumerated(EnumType.STRING)
    @Column(name = "call_outcome", updatable = false, length = 16)
    private CallInfo.Outcome callOutcome;

    @Column(name = "call_duration_seconds", updatable = false)
    private Integer callDurationSeconds;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "deleted_at")
    private Instant deletedAt;

    @Column(name = "deleted_by")
    private UUID deletedBy;

    @Column(name = "edited_at")
    private Instant editedAt;

    @Column(name = "forwarded_from_group_id", updatable = false)
    private UUID forwardedFromGroupId;

    @Column(name = "forwarded_from_message_id", updatable = false)
    private UUID forwardedFromMessageId;

    @Column(name = "pinned_at")
    private Instant pinnedAt;

    @Column(name = "pinned_by")
    private UUID pinnedBy;

    @Column(name = "pinned_until")
    private Instant pinnedUntil;

    protected MessageEntity() {
        // For JPA.
    }

    private MessageEntity(
            UUID groupId,
            UUID senderId,
            MessageType type,
            String body,
            UUID clientMessageId,
            Instant createdAt
    ) {
        this.groupId = groupId;
        this.senderId = senderId;
        this.type = type;
        this.body = body;
        this.clientMessageId = clientMessageId;
        this.createdAt = createdAt;
    }

    /**
     * @param clientMessageId chosen by the sending app so a retry is stored once; may be null
     */
    public static MessageEntity text(UUID groupId, UUID senderId, String body, UUID clientMessageId, Instant now) {
        return new MessageEntity(groupId, senderId, MessageType.TEXT, body, clientMessageId, now);
    }

    /** A member's message that answers {@code replyToId}, a message of the same group. */
    public static MessageEntity reply(
            UUID groupId,
            UUID senderId,
            String body,
            UUID clientMessageId,
            UUID replyToId,
            Instant now
    ) {
        MessageEntity message = text(groupId, senderId, body, clientMessageId, now);
        message.replyToId = replyToId;
        return message;
    }

    /**
     * A member's message carrying an uploaded photo, file or recording (and optional caption).
     * Sets {@code referenceId} to {@code attachmentId} to satisfy {@code chk_messages_reference}.
     */
    public static MessageEntity attachment(
            UUID groupId,
            UUID senderId,
            MessageType type,
            String caption,
            UUID clientMessageId,
            UUID replyToId,
            UUID attachmentId,
            String fileName,
            String contentType,
            long sizeBytes,
            Integer durationMs,
            Instant now
    ) {
        return attachment(
                groupId, senderId, type, caption, clientMessageId, replyToId,
                attachmentId, fileName, contentType, sizeBytes, durationMs, false, now);
    }

    public static MessageEntity attachment(
            UUID groupId,
            UUID senderId,
            MessageType type,
            String caption,
            UUID clientMessageId,
            UUID replyToId,
            UUID attachmentId,
            String fileName,
            String contentType,
            long sizeBytes,
            Integer durationMs,
            boolean viewOnce,
            Instant now
    ) {
        MessageEntity message = new MessageEntity(groupId, senderId, type, caption, clientMessageId, now);
        message.replyToId = replyToId;
        message.referenceId = attachmentId;
        message.attachmentId = attachmentId;
        message.attachmentFileName = fileName;
        message.attachmentContentType = contentType;
        message.attachmentSizeBytes = sizeBytes;
        message.attachmentDurationMs = durationMs;
        message.attachmentViewOnce = viewOnce;
        return message;
    }

    /** A message from CircleUp itself, such as "Video call started". It has no sender. */
    public static MessageEntity system(UUID groupId, String body, Instant now) {
        return new MessageEntity(groupId, null, MessageType.SYSTEM, body, null, now);
    }

    /** A poll message created by a member; {@code body} holds the question text. */
    public static MessageEntity poll(
            UUID groupId,
            UUID senderId,
            String question,
            UUID clientMessageId,
            Instant now
    ) {
        return new MessageEntity(groupId, senderId, MessageType.POLL, question, clientMessageId, now);
    }

    /** A card about {@code referenceId} in the service that owns {@code type}. */
    public static MessageEntity card(
            UUID groupId,
            UUID senderId,
            MessageType type,
            UUID referenceId,
            String preview,
            Instant now
    ) {
        MessageEntity message = new MessageEntity(groupId, senderId, type, preview, null, now);
        message.referenceId = referenceId;
        return message;
    }

    /** A call that is over, from its caller; {@code text} is for the chat list and notifications. */
    public static MessageEntity call(UUID groupId, UUID callerId, UUID callId, CallInfo call, String text, Instant now) {
        MessageEntity message = card(groupId, callerId, MessageType.CALL, callId, text, now);
        message.callVideo = call.video();
        message.callOutcome = call.outcome();
        message.callDurationSeconds = call.durationSeconds();
        return message;
    }

    /** A message forwarded from another group chat. */
    public static MessageEntity forwarded(
            UUID groupId,
            UUID senderId,
            String body,
            UUID fromGroupId,
            UUID fromMessageId,
            Instant now
    ) {
        MessageEntity message = text(groupId, senderId, body, null, now);
        message.forwardedFromGroupId = fromGroupId;
        message.forwardedFromMessageId = fromMessageId;
        return message;
    }

    /**
     * An end-to-end encrypted MLS message (optional encrypted attachment reference). Always stores
     * {@code body = null}.
     */
    public static MessageEntity encrypted(
            UUID groupId,
            UUID senderId,
            MessageType type,
            UUID clientMessageId,
            UUID replyToId,
            UUID attachmentId,
            long sizeBytes,
            Integer durationMs,
            boolean viewOnce,
            int e2eeVersion,
            Long e2eeEpoch,
            String e2eeCiphertext,
            UUID e2eeSenderDeviceId,
            Instant now
    ) {
        MessageEntity message = new MessageEntity(groupId, senderId, type, null, clientMessageId, now);
        message.replyToId = replyToId;
        if (attachmentId != null) {
            message.referenceId = attachmentId;
            message.attachmentId = attachmentId;
            message.attachmentFileName = "encrypted.bin";
            message.attachmentContentType = "application/octet-stream";
            message.attachmentSizeBytes = sizeBytes;
            message.attachmentDurationMs = durationMs;
            message.attachmentViewOnce = viewOnce;
        }
        message.e2eeVersion = e2eeVersion;
        message.e2eeEpoch = e2eeEpoch;
        message.e2eeCiphertext = e2eeCiphertext;
        message.e2eeSenderDeviceId = e2eeSenderDeviceId;
        return message;
    }

    public void editEncrypted(int e2eeVersion, Long e2eeEpoch, String e2eeCiphertext, UUID e2eeSenderDeviceId, Instant now) {
        this.body = null;
        this.e2eeVersion = e2eeVersion;
        this.e2eeEpoch = e2eeEpoch;
        this.e2eeCiphertext = e2eeCiphertext;
        this.e2eeSenderDeviceId = e2eeSenderDeviceId;
        this.editedAt = now;
    }

    public void editBody(String nextBody, Instant now) {
        this.body = nextBody;
        this.editedAt = now;
    }

    /** @param until when the pin ends by itself; null for never */
    public void pin(UUID actorId, Instant now, Instant until) {
        this.pinnedAt = now;
        this.pinnedBy = actorId;
        this.pinnedUntil = until;
    }

    public void unpin() {
        this.pinnedAt = null;
        this.pinnedBy = null;
        this.pinnedUntil = null;
    }

    /**
     * Clears the text and attachment metadata and records who deleted it and when.
     * The row (and {@code referenceId}) stays so the history keeps its place and constraints hold.
     */
    public void markDeleted(UUID deletedBy, Instant now) {
        this.body = null;
        this.attachmentId = null;
        this.attachmentFileName = null;
        this.attachmentContentType = null;
        this.attachmentSizeBytes = null;
        this.attachmentDurationMs = null;
        this.attachmentViewOnce = false;
        this.e2eeVersion = null;
        this.e2eeEpoch = null;
        this.e2eeCiphertext = null;
        this.e2eeSenderDeviceId = null;
        this.deletedAt = now;
        this.deletedBy = deletedBy;
        unpin();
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

    public MessageType getType() {
        return type;
    }

    /** Null once the message is deleted (or for an attachment without a caption). */
    public String getBody() {
        return body;
    }

    public UUID getClientMessageId() {
        return clientMessageId;
    }

    /** The message this one answers; null for most. */
    public UUID getReplyToId() {
        return replyToId;
    }

    /** What a card is about, in the service that owns it; null for other messages. */
    public UUID getReferenceId() {
        return referenceId;
    }

    public UUID getAttachmentId() {
        return attachmentId;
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

    /** How long a voice message is; null for the others. */
    public Integer getAttachmentDurationMs() {
        return attachmentDurationMs;
    }

    public boolean isAttachmentViewOnce() {
        return attachmentViewOnce;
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

    public boolean isEncrypted() {
        return e2eeVersion != null;
    }

    /** Null for everything but a CALL. */
    public CallInfo getCall() {
        return callOutcome == null ? null : new CallInfo(callVideo, callOutcome, callDurationSeconds);
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getDeletedAt() {
        return deletedAt;
    }

    public UUID getDeletedBy() {
        return deletedBy;
    }

    public Instant getEditedAt() {
        return editedAt;
    }

    public UUID getForwardedFromGroupId() {
        return forwardedFromGroupId;
    }

    public UUID getForwardedFromMessageId() {
        return forwardedFromMessageId;
    }

    public Instant getPinnedAt() {
        return pinnedAt;
    }

    public UUID getPinnedBy() {
        return pinnedBy;
    }

    /** When the pin ends by itself; null for never. */
    public Instant getPinnedUntil() {
        return pinnedUntil;
    }

    public boolean isDeleted() {
        return deletedAt != null;
    }
}
