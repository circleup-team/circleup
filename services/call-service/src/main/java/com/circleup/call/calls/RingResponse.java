package com.circleup.call.calls;

import java.util.List;
import java.util.UUID;

/**
 * Who was rung by {@code POST /api/v1/calls/{callId}/ring}: without those already in the call and
 * those rung a moment ago.
 */
public record RingResponse(List<UUID> rungUserIds) {
}
