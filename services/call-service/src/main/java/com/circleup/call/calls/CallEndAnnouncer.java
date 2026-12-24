package com.circleup.call.calls;

import com.circleup.call.grpc.client.GroupServiceClient;
import com.circleup.call.grpc.client.GroupServiceException;
import com.circleup.call.livekit.LiveKitException;
import com.circleup.call.livekit.LiveKitRoomClient;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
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

    /**
     * @param call    a call that has ended
     * @param endedBy left out of the notification, since they know; null to tell every member
     */
    public void callEnded(CallEntity call, UUID endedBy) {
        presence.callEnded(call.getId());
        try {
            liveKit.deleteRoom(call.getRoomName());
        } catch (LiveKitException ex) {
            log.warn("Could not close room {} of ended call {}", call.getRoomName(), call.getId(), ex);
        }
        Map<String, String> data = new LinkedHashMap<>();
        data.put("callId", call.getId().toString());
        data.put("groupId", call.getGroupId().toString());
        data.put("endReason", call.getEndReason().name());
        try {
            groupService.notifyGroup(call.getGroupId(), ENDED_NOTIFICATION_TYPE, "Call ended",
                    message(call.getEndReason()), endedBy == null ? List.of() : List.of(endedBy), data);
        } catch (GroupServiceException ex) {
            log.warn("Could not tell group {} that call {} ended", call.getGroupId(), call.getId(), ex);
        }
        chatAnnouncer.callEnded(call);
    }

    static String message(CallEndReason reason) {
        return switch (reason) {
            case NO_ANSWER -> "Nobody answered the group call";
            case MAX_DURATION -> "The group call reached its time limit";
            default -> "The group call has ended";
        };
    }
}
