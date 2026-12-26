package com.circleup.call.calls;

import java.util.List;

/**
 * Body of {@code GET /api/v1/calls/{callId}}: the call and the people in it now.
 *
 * @param participants empty once the call has ended
 * @param away         who was rung or in the call, and is not in it now
 */
public record CallDetailsDto(
        CallDto call,
        List<ParticipantDto> participants,
        List<AwayMemberDto> away
) {

    public CallDetailsDto(CallDto call, List<ParticipantDto> participants) {
        this(call, participants, List.of());
    }
}
