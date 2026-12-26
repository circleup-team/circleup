package com.circleup.group.invites;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/**
 * JPA entity mapped to the {@code invites} table defined in {@code V1__init_group_schema.sql}.
 */
@Entity
@Table(name = "invites")
public class InviteEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Column(name = "group_id", nullable = false, updatable = false)
    private UUID groupId;

    @Column(name = "invited_by", nullable = false, updatable = false)
    private UUID invitedBy;

    @Column(name = "invitee_user_id")
    private UUID inviteeUserId;

    @Column(name = "invitee_contact", length = 255)
    private String inviteeContact;

    @Column(name = "token", nullable = false, unique = true, length = 128, updatable = false)
    private String token;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 32)
    private InviteStatus status = InviteStatus.PENDING;

    @Column(name = "expires_at", nullable = false)
    private Instant expiresAt;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    protected InviteEntity() {
    }

    public InviteEntity(
            UUID groupId,
            UUID invitedBy,
            UUID inviteeUserId,
            String inviteeContact,
            String token,
            InviteStatus status,
            Instant expiresAt
    ) {
        this.groupId = Objects.requireNonNull(groupId, "groupId must not be null");
        this.invitedBy = Objects.requireNonNull(invitedBy, "invitedBy must not be null");
        this.inviteeUserId = inviteeUserId;
        this.inviteeContact = inviteeContact;
        this.token = Objects.requireNonNull(token, "token must not be null");
        this.status = status != null ? status : InviteStatus.PENDING;
        this.expiresAt = Objects.requireNonNull(expiresAt, "expiresAt must not be null");
    }

    @PrePersist
    void onCreate() {
        if (createdAt == null) {
            createdAt = Instant.now();
        }
        if (status == null) {
            status = InviteStatus.PENDING;
        }
    }

    public UUID getId() {
        return id;
    }

    public void setId(UUID id) {
        this.id = id;
    }

    public UUID getGroupId() {
        return groupId;
    }

    public UUID getInvitedBy() {
        return invitedBy;
    }

    public UUID getInviteeUserId() {
        return inviteeUserId;
    }

    public UUID setInviteeUserId(UUID inviteeUserId) {
        this.inviteeUserId = inviteeUserId;
        return this.inviteeUserId;
    }

    public String getInviteeContact() {
        return inviteeContact;
    }

    public String getToken() {
        return token;
    }

    public InviteStatus getStatus() {
        return status;
    }

    public void setStatus(InviteStatus status) {
        this.status = Objects.requireNonNull(status, "status must not be null");
    }

    public Instant getExpiresAt() {
        return expiresAt;
    }

    public void setExpiresAt(Instant expiresAt) {
        this.expiresAt = Objects.requireNonNull(expiresAt, "expiresAt must not be null");
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public void setCreatedAt(Instant createdAt) {
        this.createdAt = createdAt;
    }

    /**
     * A shareable link: anyone who has it can join until it expires or is revoked. Every other invite
     * is for one person and is used up by their answer.
     */
    public boolean isLink() {
        return inviteeContact == null && inviteeUserId == null;
    }

    /**
     * Resolves the effective invite status at {@code now}, treating {@link InviteStatus#PENDING}
     * invites whose {@code expiresAt} is at or before {@code now} as {@link InviteStatus#EXPIRED}.
     */
    public InviteStatus effectiveStatus(Instant now) {
        Objects.requireNonNull(now, "now must not be null");
        if (status == InviteStatus.PENDING && !expiresAt.isAfter(now)) {
            return InviteStatus.EXPIRED;
        }
        return status;
    }
}
