package com.circleup.group.permissions;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/**
 * Per-group moderation and permission settings managed exclusively by the group owner.
 */
@Entity
@Table(name = "group_permissions")
public class GroupPermissionsEntity {

    @Id
    @Column(name = "group_id", nullable = false, updatable = false)
    private UUID groupId;

    @Enumerated(EnumType.STRING)
    @Column(name = "send_messages_mode", nullable = false, length = 32)
    private GroupAccessMode sendMessagesMode = GroupAccessMode.OWNER_ONLY;

    @Enumerated(EnumType.STRING)
    @Column(name = "edit_info_mode", nullable = false, length = 32)
    private GroupAccessMode editInfoMode = GroupAccessMode.OWNER_ONLY;

    @Enumerated(EnumType.STRING)
    @Column(name = "invite_members_mode", nullable = false, length = 32)
    private GroupAccessMode inviteMembersMode = GroupAccessMode.OWNER_ONLY;

    @Column(name = "approve_new_members", nullable = false)
    private boolean approveNewMembers = false;

    @Column(name = "allow_member_media", nullable = false)
    private boolean allowMemberMedia = true;

    @Column(name = "allow_member_files", nullable = false)
    private boolean allowMemberFiles = true;

    @Column(name = "allow_member_voice", nullable = false)
    private boolean allowMemberVoice = true;

    @Column(name = "allow_member_polls", nullable = false)
    private boolean allowMemberPolls = true;

    @Column(name = "allow_member_pins", nullable = false)
    private boolean allowMemberPins = false;

    @Column(name = "slow_mode_seconds", nullable = false)
    private int slowModeSeconds = 0;

    @Column(name = "updated_by")
    private UUID updatedBy;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected GroupPermissionsEntity() {
    }

    public GroupPermissionsEntity(UUID groupId, UUID updatedBy) {
        this.groupId = Objects.requireNonNull(groupId, "groupId must not be null");
        this.updatedBy = updatedBy;
    }

    @PrePersist
    void onCreate() {
        Instant now = Instant.now();
        if (createdAt == null) {
            createdAt = now;
        }
        if (updatedAt == null) {
            updatedAt = now;
        }
        ensureNonNullEnums();
    }

    @PreUpdate
    void onUpdate() {
        updatedAt = Instant.now();
        ensureNonNullEnums();
    }

    private void ensureNonNullEnums() {
        if (sendMessagesMode == null) {
            sendMessagesMode = GroupAccessMode.OWNER_ONLY;
        }
        if (editInfoMode == null) {
            editInfoMode = GroupAccessMode.OWNER_ONLY;
        }
        if (inviteMembersMode == null) {
            inviteMembersMode = GroupAccessMode.OWNER_ONLY;
        }
    }

    public UUID getGroupId() {
        return groupId;
    }

    public GroupAccessMode getSendMessagesMode() {
        return sendMessagesMode;
    }

    public void setSendMessagesMode(GroupAccessMode sendMessagesMode) {
        this.sendMessagesMode = sendMessagesMode;
    }

    public GroupAccessMode getEditInfoMode() {
        return editInfoMode;
    }

    public void setEditInfoMode(GroupAccessMode editInfoMode) {
        this.editInfoMode = editInfoMode;
    }

    public GroupAccessMode getInviteMembersMode() {
        return inviteMembersMode;
    }

    public void setInviteMembersMode(GroupAccessMode inviteMembersMode) {
        this.inviteMembersMode = inviteMembersMode;
    }

    public boolean isApproveNewMembers() {
        return approveNewMembers;
    }

    public void setApproveNewMembers(boolean approveNewMembers) {
        this.approveNewMembers = approveNewMembers;
    }

    public boolean isAllowMemberMedia() {
        return allowMemberMedia;
    }

    public void setAllowMemberMedia(boolean allowMemberMedia) {
        this.allowMemberMedia = allowMemberMedia;
    }

    public boolean isAllowMemberFiles() {
        return allowMemberFiles;
    }

    public void setAllowMemberFiles(boolean allowMemberFiles) {
        this.allowMemberFiles = allowMemberFiles;
    }

    public boolean isAllowMemberVoice() {
        return allowMemberVoice;
    }

    public void setAllowMemberVoice(boolean allowMemberVoice) {
        this.allowMemberVoice = allowMemberVoice;
    }

    public boolean isAllowMemberPolls() {
        return allowMemberPolls;
    }

    public void setAllowMemberPolls(boolean allowMemberPolls) {
        this.allowMemberPolls = allowMemberPolls;
    }

    public boolean isAllowMemberPins() {
        return allowMemberPins;
    }

    public void setAllowMemberPins(boolean allowMemberPins) {
        this.allowMemberPins = allowMemberPins;
    }

    public int getSlowModeSeconds() {
        return slowModeSeconds;
    }

    public void setSlowModeSeconds(int slowModeSeconds) {
        this.slowModeSeconds = slowModeSeconds;
    }

    public UUID getUpdatedBy() {
        return updatedBy;
    }

    public void setUpdatedBy(UUID updatedBy) {
        this.updatedBy = updatedBy;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public void setCreatedAt(Instant createdAt) {
        this.createdAt = createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    public void setUpdatedAt(Instant updatedAt) {
        this.updatedAt = updatedAt;
    }
}
