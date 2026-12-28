package com.circleup.group.group;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/**
 * JPA entity mapped to the {@code group_members} table defined in {@code V1__init_group_schema.sql}.
 */
@Entity
@Table(name = "group_members")
@IdClass(GroupMemberId.class)
public class GroupMemberEntity {

    @Id
    @Column(name = "group_id", nullable = false, updatable = false)
    private UUID groupId;

    @Id
    @Column(name = "user_id", nullable = false, updatable = false)
    private UUID userId;

    @Enumerated(EnumType.STRING)
    @Column(name = "role", nullable = false, length = 32)
    private GroupRole role = GroupRole.MEMBER;

    @Column(name = "joined_at", nullable = false, updatable = false)
    private Instant joinedAt;

    @Column(name = "chat_muted_forever", nullable = false)
    private boolean chatMutedForever = false;

    @Column(name = "chat_muted_until")
    private Instant chatMutedUntil;

    @Column(name = "chat_muted_by")
    private UUID chatMutedBy;

    protected GroupMemberEntity() {
    }

    public GroupMemberEntity(UUID groupId, UUID userId, GroupRole role) {
        this.groupId = Objects.requireNonNull(groupId, "groupId must not be null");
        this.userId = Objects.requireNonNull(userId, "userId must not be null");
        this.role = role != null ? role : GroupRole.MEMBER;
    }

    @PrePersist
    void onCreate() {
        if (joinedAt == null) {
            joinedAt = Instant.now();
        }
        if (role == null) {
            role = GroupRole.MEMBER;
        }
    }

    public UUID getGroupId() {
        return groupId;
    }

    public UUID getUserId() {
        return userId;
    }

    public GroupRole getRole() {
        return role;
    }

    public void setRole(GroupRole role) {
        this.role = role;
    }

    public Instant getJoinedAt() {
        return joinedAt;
    }

    public void setJoinedAt(Instant joinedAt) {
        this.joinedAt = joinedAt;
    }

    public boolean isChatMutedForever() {
        return chatMutedForever;
    }

    public void setChatMutedForever(boolean chatMutedForever) {
        this.chatMutedForever = chatMutedForever;
    }

    public Instant getChatMutedUntil() {
        return chatMutedUntil;
    }

    public void setChatMutedUntil(Instant chatMutedUntil) {
        this.chatMutedUntil = chatMutedUntil;
    }

    public UUID getChatMutedBy() {
        return chatMutedBy;
    }

    public void setChatMutedBy(UUID chatMutedBy) {
        this.chatMutedBy = chatMutedBy;
    }

    public boolean isChatMutedAt(Instant now) {
        return chatMutedForever || (chatMutedUntil != null && chatMutedUntil.isAfter(now));
    }
}
