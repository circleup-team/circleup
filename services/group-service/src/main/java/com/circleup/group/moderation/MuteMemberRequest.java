package com.circleup.group.moderation;

/**
 * Request to mute a group member from chatting permanently or for {@code durationSeconds} (#7).
 */
public record MuteMemberRequest(
        Integer durationSeconds,
        Boolean permanent
) {
}
