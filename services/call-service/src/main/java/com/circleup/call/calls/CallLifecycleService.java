package com.circleup.call.calls;

import com.circleup.call.exception.CallException;
import com.circleup.call.exception.CallException.Reason;
import com.circleup.call.grpc.client.GroupServiceClient;
import com.circleup.call.grpc.client.GroupServiceException;
import com.circleup.call.livekit.LiveKitException;
import com.circleup.call.livekit.LiveKitProperties;
import com.circleup.call.livekit.LiveKitRoomClient;
import com.circleup.call.livekit.LiveKitTokenSigner;
import com.circleup.call.livekit.LiveKitTokenSigner.JoinToken;
import com.circleup.call.rules.CallRuleService;
import com.circleup.call.rules.EffectiveCallRules;
import com.circleup.common.security.CurrentUser;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * What members do with a call once it has started: join it and get a LiveKit token (FR-CALL-03),
 * decline the ring (FR-CALL-04), leave (FR-CALL-05), end it for everyone (FR-CALL-06) and share
 * their microphone and camera state (FR-CALL-07).
 *
 * <p>Group Service and LiveKit are called outside the database transactions of
 * {@link CallStateStore}. Once a call has ended in the database, closing its LiveKit room and
 * telling the members are best effort: LiveKit removes an empty room by itself, and the apps
 * also learn that the call ended from the room closing.
 */
@Service
public class CallLifecycleService {

    /** {@code notification_type} sent to the caller when a member declines. */
    public static final String DECLINED_NOTIFICATION_TYPE = "CALL_DECLINED";
    /** {@code notification_type} sent to the group when a call ends, so ringing phones stop. */
    public static final String ENDED_NOTIFICATION_TYPE = "CALL_ENDED";

    /** Group roles, besides the caller, that may end a call for everyone. */
    static final Set<String> ROLES_THAT_MAY_END = Set.of("OWNER", "ADMIN");

    static final String MSG_NOT_MEMBER = "You are not a member of this group";
    static final String MSG_CALLS_DISABLED = "Calls are turned off";
    static final String MSG_MAY_NOT_END =
            "Only the person who started the call or a group admin can end it for everyone";
    static final String MSG_GROUP_UNAVAILABLE = "Could not reach Group Service. Try again";

    private static final Logger log = LoggerFactory.getLogger(CallLifecycleService.class);

    private final CallStateStore store;
    private final CallRepository callRepository;
    private final CallRuleService ruleService;
    private final GroupServiceClient groupService;
    private final LiveKitRoomClient liveKit;
    private final LiveKitTokenSigner tokenSigner;
    private final LiveKitProperties liveKitProperties;
    private final Clock clock;

    @Autowired
    public CallLifecycleService(
            CallStateStore store,
            CallRepository callRepository,
            CallRuleService ruleService,
            GroupServiceClient groupService,
            LiveKitRoomClient liveKit,
            LiveKitTokenSigner tokenSigner,
            LiveKitProperties liveKitProperties
    ) {
        this(store, callRepository, ruleService, groupService, liveKit, tokenSigner, liveKitProperties,
                Clock.systemUTC());
    }

    public CallLifecycleService(
            CallStateStore store,
            CallRepository callRepository,
            CallRuleService ruleService,
            GroupServiceClient groupService,
            LiveKitRoomClient liveKit,
            LiveKitTokenSigner tokenSigner,
            LiveKitProperties liveKitProperties,
            Clock clock
    ) {
        this.store = store;
        this.callRepository = callRepository;
        this.ruleService = ruleService;
        this.groupService = groupService;
        this.liveKit = liveKit;
        this.tokenSigner = tokenSigner;
        this.liveKitProperties = liveKitProperties;
        this.clock = clock;
    }

    /**
     * The call and the people in it, for members of its group.
     *
     * @throws CallException NOT_FOUND, FORBIDDEN, UNAVAILABLE
     */
    public CallDetailsDto getCall(UUID callId, UUID userId) {
        CallEntity call = find(callId);
        requireMember(call.getGroupId(), userId);
        return store.details(callId).orElseThrow(CallLifecycleService::notFound);
    }

    /**
     * Lets a member into the call and gives them a LiveKit token for its room (FR-CALL-03).
     *
     * <ol>
     *   <li>The user must be a member of the group, and calls must be on both for them and for
     *       the org and region the call was started in (R-CALL-1).</li>
     *   <li>At most R-CALL-2 people can be in the call at once.</li>
     *   <li>The token lets them publish the microphone, and the camera only in a video call while
     *       R-CALL-4 allows video for both them and the call.</li>
     *   <li>The first member other than the caller to join makes a ringing call active.</li>
     * </ol>
     *
     * @throws CallException NOT_FOUND, FORBIDDEN, CONFLICT (ended or full), UNAVAILABLE
     */
    public JoinCallResponse join(UUID callId, CurrentUser user, JoinCallRequest request) {
        CallEntity call = find(callId);
        requireMember(call.getGroupId(), user.userId());
        EffectiveCallRules userRules = ruleService.getEffectiveRules(user.orgId(), user.region());
        EffectiveCallRules callRules = ruleService.getEffectiveRules(call.getOrgId(), call.getRegion());
        if (!userRules.callsEnabled() || !callRules.callsEnabled()) {
            throw new CallException(Reason.FORBIDDEN, MSG_CALLS_DISABLED);
        }
        boolean videoPermitted = videoPermitted(call, userRules, callRules);

        CallStateStore.Joined joined = store.join(callId, user.userId(),
                request == null ? JoinCallRequest.DEFAULTS : request,
                callRules.maxParticipants(), videoPermitted, now());

        List<String> sources = new ArrayList<>(List.of(LiveKitTokenSigner.SOURCE_MICROPHONE));
        if (videoPermitted) {
            sources.add(LiveKitTokenSigner.SOURCE_CAMERA);
        }
        Map<String, String> metadata = new LinkedHashMap<>();
        metadata.put("callId", callId.toString());
        metadata.put("groupId", call.getGroupId().toString());
        JoinToken token = tokenSigner.joinToken(call.getRoomName(), user.userId().toString(), metadata, sources,
                liveKitProperties.joinTokenTtl());

        log.info("{} joined call {} (status {})", user.userId(), callId, joined.call().getStatus());
        return new JoinCallResponse(
                CallDto.from(joined.call()),
                liveKitProperties.wsUrl(),
                call.getRoomName(),
                token.token(),
                token.expiresAt(),
                ParticipantDto.from(joined.participant()));
    }

    /**
     * Turns down the ring (FR-CALL-04). The caller is told; if the call is still ringing and every
     * other member has declined, it ends. Declining twice, or declining a call that has ended,
     * changes nothing.
     *
     * @throws CallException NOT_FOUND, FORBIDDEN, CONFLICT (the caller, or someone in the call), UNAVAILABLE
     */
    public CallDto decline(UUID callId, UUID userId) {
        CallEntity call = find(callId);
        requireMember(call.getGroupId(), userId);
        Set<UUID> memberIds = call.getStatus() == CallStatus.RINGING ? memberIdsOrNull(call.getGroupId()) : null;

        CallStateStore.Outcome outcome = store.decline(callId, userId, memberIds, now());
        CallEntity after = outcome.call();
        if (outcome.changed()) {
            log.info("{} declined call {}", userId, callId);
            Map<String, String> data = callData(after);
            data.put("userId", userId.toString());
            notifyUsers(List.of(after.getStartedBy()), DECLINED_NOTIFICATION_TYPE, "Call declined",
                    "A member declined your call", data);
        }
        if (outcome.ended()) {
            closeRoomAndAnnounceEnd(after, null);
        }
        return CallDto.from(after);
    }

    /**
     * Takes the user out of the call (FR-CALL-05) and disconnects them from its room. When the
     * last person leaves, the call ends. Leaving a call one is not in changes nothing.
     *
     * @throws CallException NOT_FOUND, FORBIDDEN (not in the call and not a member), UNAVAILABLE
     */
    public CallDto leave(UUID callId, UUID userId) {
        CallEntity call = find(callId);
        CallStateStore.Outcome outcome = store.leave(callId, userId, now());
        CallEntity after = outcome.call();
        if (!outcome.changed()) {
            // Someone removed from the group can still leave a call they are in, but nobody else
            // may learn about the call this way.
            requireMember(call.getGroupId(), userId);
            return CallDto.from(after);
        }

        log.info("{} left call {}{}", userId, callId, outcome.ended() ? "; it has ended" : "");
        if (outcome.ended()) {
            closeRoomAndAnnounceEnd(after, null);
        } else {
            try {
                liveKit.removeParticipant(after.getRoomName(), userId.toString());
            } catch (LiveKitException ex) {
                log.warn("Could not disconnect {} from room {} of call {}", userId, after.getRoomName(), callId, ex);
            }
        }
        return CallDto.from(after);
    }

    /**
     * Ends the call for everyone (FR-CALL-06): the caller or an owner or admin of the group may.
     * Everyone is disconnected and the group is told. Ending a call that has ended changes nothing.
     *
     * @throws CallException NOT_FOUND, FORBIDDEN, UNAVAILABLE
     */
    public CallDto end(UUID callId, UUID userId) {
        CallEntity call = find(callId);
        Optional<String> role = memberRole(call.getGroupId(), userId);
        if (role.isEmpty()) {
            throw new CallException(Reason.FORBIDDEN, MSG_NOT_MEMBER);
        }
        if (!userId.equals(call.getStartedBy()) && !ROLES_THAT_MAY_END.contains(role.get())) {
            throw new CallException(Reason.FORBIDDEN, MSG_MAY_NOT_END);
        }

        CallStateStore.Outcome outcome = store.endByUser(callId, userId, now());
        if (outcome.ended()) {
            log.info("Call {} ended by {}", callId, userId);
            closeRoomAndAnnounceEnd(outcome.call(), userId);
        }
        return CallDto.from(outcome.call());
    }

    /**
     * Records whether the user's microphone is muted and their camera on (FR-CALL-07), so the
     * others and anyone who joins later see it. The apps mute the tracks themselves in LiveKit; the
     * camera cannot be turned on where the join token left it out.
     *
     * @throws CallException NOT_FOUND, CONFLICT (ended, or not in the call), FORBIDDEN (video)
     */
    public ParticipantDto updateMedia(UUID callId, CurrentUser user, UpdateMediaRequest request) {
        CallEntity call = find(callId);
        boolean videoPermitted = true;
        if (Boolean.TRUE.equals(request.videoOn())) {
            EffectiveCallRules userRules = ruleService.getEffectiveRules(user.orgId(), user.region());
            EffectiveCallRules callRules = ruleService.getEffectiveRules(call.getOrgId(), call.getRegion());
            videoPermitted = videoPermitted(call, userRules, callRules);
        }
        CallParticipantEntity participant = store.updateMedia(callId, user.userId(), request.muted(),
                request.videoOn(), videoPermitted);
        return ParticipantDto.from(participant);
    }

    private static boolean videoPermitted(CallEntity call, EffectiveCallRules userRules, EffectiveCallRules callRules) {
        return call.getType() == CallType.VIDEO && userRules.videoAllowed() && callRules.videoAllowed();
    }

    private CallEntity find(UUID callId) {
        return callRepository.findById(callId).orElseThrow(CallLifecycleService::notFound);
    }

    private static CallException notFound() {
        return new CallException(Reason.NOT_FOUND, CallStateStore.MSG_CALL_NOT_FOUND);
    }

    private void requireMember(UUID groupId, UUID userId) {
        if (memberRole(groupId, userId).isEmpty()) {
            throw new CallException(Reason.FORBIDDEN, MSG_NOT_MEMBER);
        }
    }

    private Optional<String> memberRole(UUID groupId, UUID userId) {
        try {
            return groupService.memberRole(groupId, userId);
        } catch (GroupServiceException ex) {
            log.warn("Could not check membership of {} in group {}", userId, groupId, ex);
            throw new CallException(Reason.UNAVAILABLE, MSG_GROUP_UNAVAILABLE, ex);
        }
    }

    /** Null when Group Service cannot answer: the decline is still recorded, the call just stays. */
    private Set<UUID> memberIdsOrNull(UUID groupId) {
        try {
            return groupService.getMemberIds(groupId);
        } catch (GroupServiceException ex) {
            log.warn("Could not list the members of group {}", groupId, ex);
            return null;
        }
    }

    /**
     * @param endedBy left out of the notification, since they know; null to tell every member
     */
    private void closeRoomAndAnnounceEnd(CallEntity call, UUID endedBy) {
        try {
            liveKit.deleteRoom(call.getRoomName());
        } catch (LiveKitException ex) {
            log.warn("Could not close room {} of ended call {}", call.getRoomName(), call.getId(), ex);
        }
        Map<String, String> data = callData(call);
        data.put("endReason", call.getEndReason().name());
        try {
            groupService.notifyGroup(call.getGroupId(), ENDED_NOTIFICATION_TYPE, "Call ended",
                    "The group call has ended", endedBy == null ? List.of() : List.of(endedBy), data);
        } catch (GroupServiceException ex) {
            log.warn("Could not tell group {} that call {} ended", call.getGroupId(), call.getId(), ex);
        }
    }

    private void notifyUsers(List<UUID> userIds, String type, String title, String message, Map<String, String> data) {
        try {
            groupService.notifyUsers(userIds, type, title, message, data);
        } catch (GroupServiceException ex) {
            log.warn("Could not send {} to {}", type, userIds, ex);
        }
    }

    private static Map<String, String> callData(CallEntity call) {
        Map<String, String> data = new LinkedHashMap<>();
        data.put("callId", call.getId().toString());
        data.put("groupId", call.getGroupId().toString());
        return data;
    }

    /** PostgreSQL keeps microseconds; see {@link CallService}. */
    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }
}
