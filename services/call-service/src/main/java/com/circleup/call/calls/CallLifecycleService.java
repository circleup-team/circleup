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
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * What members do with a call once it has started: join it and get a LiveKit token (FR-CALL-03),
 * decline the ring (FR-CALL-04), leave (FR-CALL-05), end it for everyone (FR-CALL-06) and share
 * their microphone and camera state (FR-CALL-07).
 *
 * <p>Group Service and LiveKit are called outside the database transactions of
 * {@link CallStateStore}. Once a call has ended in the database, {@link CallEndAnnouncer} closes
 * its room and tells the members, best effort. The Redis participant set ({@link CallPresence})
 * follows each join and leave after it has committed.
 */
@Service
public class CallLifecycleService {

    /** {@code notification_type} sent to the caller when a member declines. */
    public static final String DECLINED_NOTIFICATION_TYPE = "CALL_DECLINED";
    /** {@code notification_type} sent to the group when a call ends, so ringing phones stop. */
    public static final String ENDED_NOTIFICATION_TYPE = CallEndAnnouncer.ENDED_NOTIFICATION_TYPE;

    /** Group roles, besides the caller, that may end a call for everyone. */
    static final Set<String> ROLES_THAT_MAY_END = Set.of("OWNER", "ADMIN");

    static final String MSG_NOT_MEMBER = "You are not a member of this group";
    static final String MSG_NOT_PARTICIPANT = "You are not a participant of this call";
    static final String MSG_CALLS_DISABLED = "Calls are turned off";
    static final String MSG_DIRECT_CALLS_DISABLED = "Direct calls are turned off";
    static final String MSG_BLOCKED = "You cannot join this call right now";
    static final String MSG_MAY_NOT_END =
            "Only the person who started the call or a group admin can end it for everyone";
    static final String MSG_CHOOSE_MEMBERS = "Choose members of this group";
    static final String MSG_GROUP_UNAVAILABLE = "Could not reach Group Service. Try again";

    /** The same person is not rung twice within this time, unless they declined. */
    static final Duration RING_PAUSE = Duration.ofSeconds(10);

    private static final Logger log = LoggerFactory.getLogger(CallLifecycleService.class);

    private final CallStateStore store;
    private final CallRepository callRepository;
    private final CallRuleService ruleService;
    private final GroupServiceClient groupService;
    private final LiveKitRoomClient liveKit;
    private final LiveKitTokenSigner tokenSigner;
    private final LiveKitProperties liveKitProperties;
    private final CallPresence presence;
    private final CallEndAnnouncer endAnnouncer;
    private final Clock clock;
    @Value("${FEATURE_CALL_MEMBERS:true}")
    private boolean ringMembersEnabled = true;

    @Autowired
    public CallLifecycleService(
            CallStateStore store,
            CallRepository callRepository,
            CallRuleService ruleService,
            GroupServiceClient groupService,
            LiveKitRoomClient liveKit,
            LiveKitTokenSigner tokenSigner,
            LiveKitProperties liveKitProperties,
            CallPresence presence,
            CallEndAnnouncer endAnnouncer
    ) {
        this(store, callRepository, ruleService, groupService, liveKit, tokenSigner, liveKitProperties,
                presence, endAnnouncer, Clock.systemUTC());
    }

    public CallLifecycleService(
            CallStateStore store,
            CallRepository callRepository,
            CallRuleService ruleService,
            GroupServiceClient groupService,
            LiveKitRoomClient liveKit,
            LiveKitTokenSigner tokenSigner,
            LiveKitProperties liveKitProperties,
            CallPresence presence,
            CallEndAnnouncer endAnnouncer,
            Clock clock
    ) {
        this.store = store;
        this.callRepository = callRepository;
        this.ruleService = ruleService;
        this.groupService = groupService;
        this.liveKit = liveKit;
        this.tokenSigner = tokenSigner;
        this.liveKitProperties = liveKitProperties;
        this.presence = presence;
        this.endAnnouncer = endAnnouncer;
        this.clock = clock;
    }

    /**
     * The call and the people in it, for members of its group.
     *
     * @throws CallException NOT_FOUND, FORBIDDEN, UNAVAILABLE
     */
    public CallDetailsDto getCall(UUID callId, UUID userId) {
        CallEntity call = find(callId);
        requireCallAccess(call, userId);
        return store.details(callId).orElseThrow(CallLifecycleService::notFound);
    }

    /**
     * Lets a member or direct-call participant into the call and gives them a LiveKit token.
     */
    public JoinCallResponse join(UUID callId, CurrentUser user, JoinCallRequest request) {
        CallEntity call = find(callId);
        requireCallAccess(call, user.userId());
        if (call.isDirect() && call.getTargetUserId() != null) {
            requireNotBlocked(call.getStartedBy(), call.getTargetUserId());
        }
        EffectiveCallRules userRules = ruleService.getEffectiveRules(user.orgId(), user.region());
        EffectiveCallRules callRules = ruleService.getEffectiveRules(call.getOrgId(), call.getRegion());
        if (!userRules.callsEnabled() || !callRules.callsEnabled()) {
            throw new CallException(Reason.FORBIDDEN, MSG_CALLS_DISABLED);
        }
        if (call.isDirect() && (!userRules.directCallsEnabled() || !callRules.directCallsEnabled())) {
            throw new CallException(Reason.FORBIDDEN, MSG_DIRECT_CALLS_DISABLED);
        }
        boolean videoPermitted = videoPermitted(call, userRules, callRules);
        int maxParticipants = call.isDirect() ? 2 : callRules.maxParticipants();

        CallStateStore.Joined joined = store.join(callId, user.userId(),
                request == null ? JoinCallRequest.DEFAULTS : request,
                maxParticipants, videoPermitted, now());
        presence.joined(callId, user.userId());

        List<String> sources = new ArrayList<>(List.of(LiveKitTokenSigner.SOURCE_MICROPHONE));
        if (videoPermitted) {
            sources.add(LiveKitTokenSigner.SOURCE_CAMERA);
            sources.add(LiveKitTokenSigner.SOURCE_SCREEN);
            sources.add(LiveKitTokenSigner.SOURCE_SCREEN_AUDIO);
        }
        Map<String, String> metadata = new LinkedHashMap<>();
        call.writeContextTo(metadata);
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
     * Rings people who are not in the call: those who declined, left or did not answer, and members
     * of the group who were not called. Only someone in the call can do this.
     *
     * @param userIds whom to ring; null for everyone who is not in the call
     * @throws IllegalArgumentException if one of them cannot be in this call
     * @throws CallException NOT_FOUND, FORBIDDEN, CONFLICT (ended, or not in the call), UNAVAILABLE
     */
    public RingResponse ring(UUID callId, CurrentUser user, List<UUID> userIds) {
        if (!ringMembersEnabled) {
            throw new CallException(Reason.NOT_FOUND, "Ringing again is switched off");
        }
        CallEntity call = find(callId);
        requireCallAccess(call, user.userId());
        if (!ruleService.getEffectiveRules(user.orgId(), user.region()).callsEnabled()) {
            throw new CallException(Reason.FORBIDDEN, MSG_CALLS_DISABLED);
        }
        Set<UUID> others;
        if (call.isDirect()) {
            requireNotBlocked(call.getStartedBy(), call.getTargetUserId());
            others = new HashSet<>(Set.of(call.getStartedBy(), call.getTargetUserId()));
        } else {
            try {
                others = new HashSet<>(groupService.getMemberIds(call.getGroupId()));
            } catch (GroupServiceException ex) {
                log.warn("Could not list the members of group {}", call.getGroupId(), ex);
                throw new CallException(Reason.UNAVAILABLE, MSG_GROUP_UNAVAILABLE, ex);
            }
        }
        others.remove(user.userId());
        Collection<UUID> targets = userIds == null ? others : userIds;
        if (!others.containsAll(targets)) {
            throw new IllegalArgumentException(MSG_CHOOSE_MEMBERS);
        }

        Instant now = now();
        List<UUID> rung = store.ringAgain(callId, user.userId(), targets, now.minus(RING_PAUSE), now);
        if (!rung.isEmpty()) {
            Map<String, String> data = CallService.ringData(call);
            data.put("rungBy", user.userId().toString());
            notifyUsers(rung, CallService.RING_NOTIFICATION_TYPE, CallService.ringTitle(call),
                    CallService.ringMessage(call), data);
            log.info("{} rang {} people for call {}", user.userId(), rung.size(), callId);
        }
        return new RingResponse(rung);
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
        requireCallAccess(call, userId);
        Set<UUID> memberIds;
        if (call.getStatus() != CallStatus.RINGING) {
            memberIds = null;
        } else if (call.isDirect()) {
            memberIds = call.getTargetUserId() == null
                    ? Set.of(call.getStartedBy())
                    : Set.of(call.getStartedBy(), call.getTargetUserId());
        } else {
            memberIds = memberIdsOrNull(call.getGroupId());
        }

        CallStateStore.Outcome outcome = store.decline(callId, userId, memberIds, now());
        CallEntity after = outcome.call();
        if (outcome.changed()) {
            log.info("{} declined call {}", userId, callId);
            Map<String, String> data = callData(after);
            data.put("userId", userId.toString());
            String declineText = after.isDirect() ? "Call declined" : "A member declined your call";
            if (!userId.equals(after.getStartedBy())) {
                notifyUsers(List.of(after.getStartedBy()), DECLINED_NOTIFICATION_TYPE, "Call declined",
                        declineText, data);
            }
        }
        if (outcome.ended()) {
            endAnnouncer.callEnded(after, null);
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
            requireCallAccess(call, userId);
            return CallDto.from(after);
        }

        log.info("{} left call {}{}", userId, callId, outcome.ended() ? "; it has ended" : "");
        if (outcome.ended()) {
            endAnnouncer.callEnded(after, null);
        } else {
            presence.left(callId, userId);
            try {
                liveKit.removeParticipant(after.getRoomName(), userId.toString());
            } catch (LiveKitException ex) {
                log.warn("Could not disconnect {} from room {} of call {}", userId, after.getRoomName(), callId, ex);
            }
        }
        return CallDto.from(after);
    }

    /**
     * Ends the call for everyone (FR-CALL-06): the caller, an owner/admin of the group, or either
     * participant of a direct call may.
     *
     * @throws CallException NOT_FOUND, FORBIDDEN, UNAVAILABLE
     */
    public CallDto end(UUID callId, UUID userId) {
        CallEntity call = find(callId);
        if (call.isDirect()) {
            if (!call.isParticipant(userId)) {
                throw new CallException(Reason.FORBIDDEN, MSG_NOT_PARTICIPANT);
            }
        } else {
            Optional<String> role = memberRole(call.getGroupId(), userId);
            if (role.isEmpty()) {
                throw new CallException(Reason.FORBIDDEN, MSG_NOT_MEMBER);
            }
            if (!userId.equals(call.getStartedBy()) && !ROLES_THAT_MAY_END.contains(role.get())) {
                throw new CallException(Reason.FORBIDDEN, MSG_MAY_NOT_END);
            }
        }

        CallStateStore.Outcome outcome = store.endByUser(callId, userId, now());
        if (outcome.ended()) {
            log.info("Call {} ended by {}", callId, userId);
            endAnnouncer.callEnded(outcome.call(), userId);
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

    private void requireCallAccess(CallEntity call, UUID userId) {
        if (call.isDirect()) {
            if (!call.isParticipant(userId)) {
                throw new CallException(Reason.FORBIDDEN, MSG_NOT_PARTICIPANT);
            }
            return;
        }
        requireMember(call.getGroupId(), userId);
    }

    private void requireNotBlocked(UUID userA, UUID userB) {
        boolean blocked;
        try {
            blocked = groupService.isBlocked(userA, userB);
        } catch (GroupServiceException ex) {
            log.warn("Could not check block state between {} and {}", userA, userB, ex);
            throw new CallException(Reason.UNAVAILABLE, MSG_GROUP_UNAVAILABLE, ex);
        }
        if (blocked) {
            throw new CallException(Reason.FORBIDDEN, MSG_BLOCKED);
        }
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

    private void notifyUsers(List<UUID> userIds, String type, String title, String message, Map<String, String> data) {
        try {
            groupService.notifyUsers(userIds, type, title, message, data);
        } catch (GroupServiceException ex) {
            log.warn("Could not send {} to {}", type, userIds, ex);
        }
    }

    private static Map<String, String> callData(CallEntity call) {
        Map<String, String> data = new LinkedHashMap<>();
        call.writeContextTo(data);
        return data;
    }

    /** PostgreSQL keeps microseconds; see {@link CallService}. */
    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }
}
