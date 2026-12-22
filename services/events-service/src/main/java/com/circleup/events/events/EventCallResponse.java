package com.circleup.events.events;

import com.circleup.events.grpc.client.CallServiceClient.StartedCall;
import java.time.Instant;
import java.util.UUID;

/**
 * What {@code POST /api/v1/events/{eventId}/call} did.
 *
 * @param call          the call started, for {@code CALL}; null for {@code NOTIFY}
 * @param notifiedCount how many members were sent the notification, for {@code NOTIFY}; null for
 *                      {@code CALL}, where Call Service rings them
 */
public record EventCallResponse(
        UUID eventId,
        EventCallMode mode,
        Call call,
        Integer notifiedCount
) {

    /**
     * The group call of the event, as Call Service started it. Join it through
     * {@code POST /api/v1/calls/{callId}/join}.
     *
     * @param type   {@code AUDIO} or {@code VIDEO}
     * @param status {@code RINGING} when just started
     */
    public record Call(
            UUID callId,
            UUID groupId,
            String type,
            String status,
            UUID startedBy,
            Instant startedAt
    ) {

        static Call from(StartedCall call) {
            return new Call(call.callId(), call.groupId(), call.type(), call.status(), call.startedBy(),
                    call.startedAt());
        }
    }

    static EventCallResponse called(UUID eventId, StartedCall call) {
        return new EventCallResponse(eventId, EventCallMode.CALL, Call.from(call), null);
    }

    static EventCallResponse notified(UUID eventId, int notifiedCount) {
        return new EventCallResponse(eventId, EventCallMode.NOTIFY, null, notifiedCount);
    }
}
