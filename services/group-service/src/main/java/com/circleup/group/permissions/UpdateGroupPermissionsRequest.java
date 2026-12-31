package com.circleup.group.permissions;

/**
 * Partial or full update payload for {@code PUT}/{@code PATCH /api/groups/{groupId}/permissions}.
 */
public record UpdateGroupPermissionsRequest(
        GroupAccessMode sendMessagesMode,
        GroupAccessMode editInfoMode,
        GroupAccessMode inviteMembersMode,
        Boolean approveNewMembers,
        Boolean allowMemberMedia,
        Boolean allowMemberFiles,
        Boolean allowMemberVoice,
        Boolean allowMemberPolls,
        Boolean allowMemberPins,
        Integer slowModeSeconds
) {

    public boolean hasAnyChange() {
        return sendMessagesMode != null
                || editInfoMode != null
                || inviteMembersMode != null
                || approveNewMembers != null
                || allowMemberMedia != null
                || allowMemberFiles != null
                || allowMemberVoice != null
                || allowMemberPolls != null
                || allowMemberPins != null
                || slowModeSeconds != null;
    }
}
