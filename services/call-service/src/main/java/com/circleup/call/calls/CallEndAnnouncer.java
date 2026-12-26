package com.circleup.call.calls;

import com.circleup.call.grpc.client.GroupServiceClient;
import com.circleup.call.grpc.client.GroupServiceException;
import com.circleup.call.livekit.LiveKitException;
import com.circleup.call.livekit.LiveKitRoomClient;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessException;
import org.springframework.stereotype.Component;

/**
 * What follows once a call has ended in the database, however it ended: its LiveKit room is
 * closed, which disconnects everyone; the group is told, so ringing phones stop; and its Redis
 * participant set is deleted; and a line is posted into the group's chat. All of it is best effort: LiveKit removes an empty room by itself,
 * and the apps also learn that the call ended from the room closing.
 */
@Component
public class CallEndAnnouncer {

    /** {@code notification_type} sent to the group when a call ends. */
    public static final String ENDED_NOTIFICATION_TYPE = "CALL_ENDED";

    private static final Logger log = LoggerFactory.getLogger(CallEndAnnouncer.class);

    private final LiveKitRoomClient liveKit;
    private final GroupServiceClient groupService;
    private final CallPresence presence;
    private CallChatAnnouncer chatAnnouncer = CallChatAnnouncer.NOOP;
    private CallRingStore rings;
    private CallParticipantRepository participants;

    public CallEndAnnouncer(LiveKitRoomClient liveKit, GroupServiceClient groupService, CallPresence presence) {
        this.liveKit = liveKit;
        this.groupService = groupService;
        this.presence = presence;
    }

    /** Posts "call ended" into the group's chat; posts nothing until set. */
    @Autowired(required = false)
    public void setChatAnnouncer(CallChatAnnouncer chatAnnouncer) {
        this.chatAnnouncer = chatAnnouncer;
    }

    /** Finds who a call to some members was about; without it the whole group is told of its end. */
    @Autowired(required = false)
    public void setPeople(CallRingStore rings, CallParticipantRepository participants) {
        this.rings = rings;
        this.participants = participants;
    }

    /**
     * @param call    a call that has ended
     * @param endedBy left out of the notification, since they know; null to tell everyone the call
     *                was about: the group, or whom the caller chose and who joined
     */
    public void callEnded(CallEntity call, UUID endedBy) {
        presence.callEnded(call.getId());
        try {
            liveKit.deleteRoom(call.getRoomName());
        } catch (LiveKitException ex) {
            log.warn("Could not close room {} of ended call {}", call.getRoomName(), call.getId(), ex);
        }
        Map<String, String> data = new LinkedHashMap<>();
        call.writeContextTo(data);
        data.put("endReason", call.getEndReason().name());
        String msg = message(call);
        try {
            if (call.isDirect()) {
                List<UUID> targets = directTargets(call, endedBy);
                if (!targets.isEmpty()) {
                    groupService.notifyUsers(targets, ENDED_NOTIFICATION_TYPE, "Call ended", msg, data);
                }
            } else if (!call.ringsEveryone() && rings != null) {
                Set<UUID> targets = rings.findUserIds(call.getId());
                targets.add(call.getStartedBy());
                targets.addAll(participants.findUserIdsByCallId(call.getId()));
                targets.remove(endedBy);
                if (!targets.isEmpty()) {
                    groupService.notifyUsers(targets, ENDED_NOTIFICATION_TYPE, "Call ended", msg, data);
                }
            } else {
                groupService.notifyGroup(call.getGroupId(), ENDED_NOTIFICATION_TYPE, "Call ended",
                        msg, endedBy == null ? List.of() : List.of(endedBy), data);
            }
        } catch (GroupServiceException | DataAccessException ex) {
            log.warn("Could not tell participants that call {} ended", call.getId(), ex);
        }
        chatAnnouncer.callEnded(call);
    }

    private static List<UUID> directTargets(CallEntity call, UUID endedBy) {
        if (endedBy == null) {
            return call.getTargetUserId() == null
                    ? List.of(call.getStartedBy())
                    : List.of(call.getStartedBy(), call.getTargetUserId());
        }
        if (endedBy.equals(call.getStartedBy())) {
            return call.getTargetUserId() == null ? List.of() : List.of(call.getTargetUserId());
        }
        return List.of(call.getStartedBy());
    }

    static String message(CallEntity call) {
        if (call.isDirect()) {
            return switch (call.getEndReason()) {
                case NO_ANSWER, EVERYONE_DECLINED -> "Missed call";
                case MAX_DURATION -> "The call reached its time limit";
                default -> formatDirectCallDuration(call);
            };
        }
        return message(call.getEndReason());
    }

    private static String formatDirectCallDuration(CallEntity call) {
        if (call.getStartedAt() == null || call.getEndedAt() == null) {
            return "Call ended";
        }
        long seconds = Math.max(0L, Duration.between(call.getStartedAt(), call.getEndedAt()).getSeconds());
        if (seconds < 60L) {
            return "Call, < 1 min";
        }
        long minutes = Math.max(1L, Math.round(seconds / 60.0));
        return "Call, " + minutes + " min";
    }

    static String message(CallEndReason reason) {
        return switch (reason) {
            case NO_ANSWER -> "Nobody answered the group call";
            case MAX_DURATION -> "The group call reached its time limit";
            default -> "The group call has ended";
        };
    }
}
