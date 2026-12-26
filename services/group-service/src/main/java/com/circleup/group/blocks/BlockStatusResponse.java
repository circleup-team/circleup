package com.circleup.group.blocks;

/**
 * Caller-scoped block state for a single target user (never discloses inbound blocks).
 */
public record BlockStatusResponse(boolean blockedByMe) {
}
