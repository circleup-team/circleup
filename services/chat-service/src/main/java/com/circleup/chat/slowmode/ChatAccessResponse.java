package com.circleup.chat.slowmode;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Live per-group chat capabilities, mute status, slow-mode countdown, and pending release stack for
 * the signed-in caller.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ChatAccessResponse(
        UUID groupId,
        boolean isOwner,
        String role,
        boolean chatMuted,
        Instant mutedUntil,
        String sendMessagesMode,
        boolean allowMemberMedia,
        boolean allowMemberFiles,
        boolean allowMemberVoice,
        boolean allowMemberPolls,
        boolean allowMemberPins,
        int slowModeSeconds,
        boolean canSend,
        Instant nextAllowedAt,
        long remainingSeconds,
        boolean frozen,
        List<SlowModeQueueDto> queuedMessages
) {
}
