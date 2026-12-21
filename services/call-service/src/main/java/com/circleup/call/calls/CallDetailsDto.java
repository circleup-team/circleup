package com.circleup.call.calls;

import java.util.List;

/**
 * Body of {@code GET /api/v1/calls/{callId}}: the call and the people in it now.
 *
 * @param participants empty once the call has ended
 */
public record CallDetailsDto(
        CallDto call,
        List<ParticipantDto> participants
) {
}
