package com.circleup.group.permissions;

import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/**
 * API representation of a group's owner-managed permissions and moderation rules.
 */
public record GroupPermissionsDto(
        UUID groupId,
        GroupAccessMode sendMessagesMode,
        GroupAccessMode editInfoMode,
        GroupAccessMode inviteMembersMode,
        boolean approveNewMembers,
        boolean allowMemberMedia,
        boolean allowMemberFiles,
        boolean allowMemberVoice,
        boolean allowMemberPolls,
        boolean allowMemberPins,
        int slowModeSeconds
) {

    public static final Set<Integer> ALLOWED_SLOW_MODE_SECONDS = Set.of(0, 5, 15, 30, 60, 300);

    public static GroupPermissionsDto defaultsFor(UUID groupId) {
        return new GroupPermissionsDto(
                Objects.requireNonNull(groupId, "groupId must not be null"),
                GroupAccessMode.OWNER_ONLY,
                GroupAccessMode.OWNER_ONLY,
                GroupAccessMode.OWNER_ONLY,
                false,
                true,
                true,
                true,
                true,
                false,
                0
        );
    }

    public static GroupPermissionsDto from(GroupPermissionsEntity entity) {
        Objects.requireNonNull(entity, "entity must not be null");
        return new GroupPermissionsDto(
                entity.getGroupId(),
                entity.getSendMessagesMode() != null ? entity.getSendMessagesMode() : GroupAccessMode.OWNER_ONLY,
                entity.getEditInfoMode() != null ? entity.getEditInfoMode() : GroupAccessMode.OWNER_ONLY,
                entity.getInviteMembersMode() != null ? entity.getInviteMembersMode() : GroupAccessMode.OWNER_ONLY,
                entity.isApproveNewMembers(),
                entity.isAllowMemberMedia(),
                entity.isAllowMemberFiles(),
                entity.isAllowMemberVoice(),
                entity.isAllowMemberPolls(),
                entity.isAllowMemberPins(),
                entity.getSlowModeSeconds()
        );
    }
}
