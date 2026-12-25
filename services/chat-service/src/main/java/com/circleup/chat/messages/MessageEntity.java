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

    @Column(name = "attachment_id")
    private UUID attachmentId;

    @Column(name = "attachment_file_name", length = 255)
    private String attachmentFileName;

    @Column(name = "attachment_content_type", length = 128)
    private String attachmentContentType;

    @Column(name = "attachment_size_bytes")
    private Long attachmentSizeBytes;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "deleted_at")
    private Instant deletedAt;

    @Column(name = "deleted_by")
    private UUID deletedBy;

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

    /** A member's message carrying an uploaded photo or file (and optional caption). */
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
            Instant now
    ) {
        MessageEntity message = new MessageEntity(groupId, senderId, type, caption, clientMessageId, now);
        message.replyToId = replyToId;
        message.attachmentId = attachmentId;
        message.attachmentFileName = fileName;
        message.attachmentContentType = contentType;
        message.attachmentSizeBytes = sizeBytes;
        return message;
    }

    /** A message from CircleUp itself, such as "Video call started". It has no sender. */
    public static MessageEntity system(UUID groupId, String body, Instant now) {
        return new MessageEntity(groupId, null, MessageType.SYSTEM, body, null, now);
    }

    /**
     * Clears the text and records who deleted it and when. The row stays, so the history keeps its
     * place and apps can show "message deleted".
     */
    public void markDeleted(UUID deletedBy, Instant now) {
        this.body = null;
        this.attachmentId = null;
        this.attachmentFileName = null;
        this.attachmentContentType = null;
        this.attachmentSizeBytes = null;
        this.deletedAt = now;
        this.deletedBy = deletedBy;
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

    /** Null once the message is deleted. */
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

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getDeletedAt() {
        return deletedAt;
    }

    public UUID getDeletedBy() {
        return deletedBy;
    }

    public boolean isDeleted() {
        return deletedAt != null;
    }
}
