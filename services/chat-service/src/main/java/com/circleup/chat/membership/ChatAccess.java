package com.circleup.chat.membership;

import java.time.Instant;

/**
 * Resolved membership role, mute status, and group permissions governing whether a user can send
 * specific content types in a chat.
 */
public record ChatAccess(
        boolean directConversation,
        String role,
        boolean owner,
        boolean chatMuted,
        Instant mutedUntil,
        String sendMessagesMode,
        boolean allowMemberMedia,
        boolean allowMemberFiles,
        boolean allowMemberVoice,
        boolean allowMemberPolls,
        boolean allowMemberPins,
        int slowModeSeconds,
        boolean frozen
) {

    public static final ChatAccess DIRECT = new ChatAccess(
            true, "MEMBER", false, false, null, "EVERYONE", true, true, true, true, true, 0, false);

    public static ChatAccess permissiveFallback(String role) {
        boolean isOwner = "OWNER".equalsIgnoreCase(role);
        return new ChatAccess(
                false,
                role == null || role.isBlank() ? "MEMBER" : role.trim().toUpperCase(),
                isOwner,
                false,
                null,
                "EVERYONE",
                true,
                true,
                true,
                true,
                false,
                0,
                false
        );
    }

    public boolean canSendMessages() {
        if (directConversation) {
            return true;
        }
        if (frozen) {
            return false;
        }
        if (owner) {
            return true;
        }
        if (chatMuted) {
            return false;
        }
        return !"OWNER_ONLY".equalsIgnoreCase(sendMessagesMode);
    }
}
