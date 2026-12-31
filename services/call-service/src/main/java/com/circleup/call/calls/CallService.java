package com.circleup.call.calls;

import com.circleup.call.exception.CallException;
import com.circleup.call.exception.CallException.Reason;
import com.circleup.call.grpc.client.GroupServiceClient;
import com.circleup.call.grpc.client.GroupServiceException;
import com.circleup.call.livekit.LiveKitException;
import com.circleup.call.livekit.LiveKitProperties;
import com.circleup.call.livekit.LiveKitRoomClient;
import com.circleup.call.rules.CallRuleService;
import com.circleup.call.rules.EffectiveCallRules;
import com.circleup.common.error.ErrorCodes;
import com.circleup.common.security.CurrentUser;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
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
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;

/**
 * Starts group calls (FR-CALL-01, FR-CALL-02).
 *
 * <p>Nothing here holds a database transaction while it waits for Group Service or LiveKit: the
 * call row is committed on its own, and the unique index on open calls decides which of two
 * simultaneous starts wins.
 */
@Service
public class CallService {

    /** {@code notification_type} of the ring sent through Group Service. */
    public static final String RING_NOTIFICATION_TYPE = "CALL_RINGING";

    static final String MSG_CALLS_DISABLED = "Calls are turned off";
    static final String MSG_DIRECT_CALLS_DISABLED = "Direct calls are turned off";
    static final String MSG_VIDEO_NOT_ALLOWED = "Video calls are not allowed. Start an audio call instead";
    static final String MSG_NOT_MEMBER = "You are not a member of this group";
    static final String MSG_CALL_NOT_ALLOWED = "This person only accepts calls from friends";
    static final String MSG_BLOCKED = "You cannot call this user right now";
    static final String MSG_CALL_IN_PROGRESS = "This group already has a call in progress";
    static final String MSG_DIRECT_CALL_IN_PROGRESS = "You already have a call with this person";
    static final String MSG_CHOOSE_MEMBERS = "Choose members of this group";
    static final String MSG_GROUP_UNAVAILABLE = "Could not reach Group Service. Try again";
    static final String MSG_LIVEKIT_UNAVAILABLE = "Could not reach the call server. Try again";

    /** How many open calls the admin list returns unless asked for another number. */
    public static final int DEFAULT_ADMIN_CALLS = 100;
    /** The most open calls the admin list returns at once. */
    public static final int MAX_ADMIN_CALLS = 500;

    /** Ties on the start time are broken by ID so the order never changes between two reads. */
    private static final Sort NEWEST_FIRST = Sort.by(Sort.Order.desc("startedAt"), Sort.Order.asc("id"));

    private static final Logger log = LoggerFactory.getLogger(CallService.class);

    private final CallRepository callRepository;
    private final CallRuleService ruleService;
    private final GroupServiceClient groupService;
    private final LiveKitRoomClient liveKit;
    private final LiveKitProperties liveKitProperties;
    private final CallPresence presence;
    private final Clock clock;
    private CallChatAnnouncer chatAnnouncer = CallChatAnnouncer.NOOP;
    private CallRingRecorder ringRecorder;
    @Value("${FEATURE_DIRECT_CALLS:true}")
    private boolean directCallsEnabled = true;
    @Value("${FEATURE_CALL_MEMBERS:true}")
    private boolean chooseMembersEnabled = true;

    @Autowired
    public CallService(
            CallRepository callRepository,
            CallRuleService ruleService,
            GroupServiceClient groupService,
            LiveKitRoomClient liveKit,
            LiveKitProperties liveKitProperties,
            CallPresence presence
    ) {
        this(callRepository, ruleService, groupService, liveKit, liveKitProperties, presence, Clock.systemUTC());
    }

    public CallService(
            CallRepository callRepository,
            CallRuleService ruleService,
            GroupServiceClient groupService,
            LiveKitRoomClient liveKit,
            LiveKitProperties liveKitProperties,
            CallPresence presence,
            Clock clock
    ) {
        this.callRepository = callRepository;
        this.ruleService = ruleService;
        this.groupService = groupService;
        this.liveKit = liveKit;
        this.liveKitProperties = liveKitProperties;
        this.presence = presence;
        this.clock = clock;
    }

    /** Posts "call started" into the group's chat; posts nothing until set. */
    @Autowired(required = false)
    public void setChatAnnouncer(CallChatAnnouncer chatAnnouncer) {
        this.chatAnnouncer = chatAnnouncer;
    }

    /** Keeps who was rung for the call history; keeps nothing until set. */
    @Autowired(required = false)
    public void setRingRecorder(CallRingRecorder ringRecorder) {
        this.ringRecorder = ringRecorder;
    }

    /** Test seam for toggling FEATURE_DIRECT_CALLS outside Spring. */
    public void setDirectCallsEnabled(boolean directCallsEnabled) {
        this.directCallsEnabled = directCallsEnabled;
    }

    /**
     * Starts a call in a group and rings every other member, or only those the caller chose.
     *
     * <ol>
     *   <li>R-CALL-1 and R-CALL-4 of the caller's org and region must allow it.</li>
     *   <li>The caller must be a member of the group.</li>
     *   <li>The group must not already have a ringing or active call (FR-CALL-01).</li>
     *   <li>A LiveKit room is created that admits at most R-CALL-2 participants.</li>
     *   <li>The other members are rung through Group Service's NotifyGroup (FR-CALL-02). This is
     *       best effort: the call stands if ringing fails, and members can still find it. A member
     *       who was not chosen is not told, but can join from the group.</li>
     * </ol>
     *
     * @return the new call, ringing
     * @throws CallException FORBIDDEN, CONFLICT or UNAVAILABLE, with a message for the user
     */
    public CallDto startCall(StartCallCommand command) {
        EffectiveCallRules rules = ruleService.getEffectiveRules(command.orgId(), command.region());
        if (!rules.callsEnabled()) {
            throw new CallException(Reason.FORBIDDEN, MSG_CALLS_DISABLED);
        }
        if (command.type() == CallType.VIDEO && !rules.videoAllowed()) {
            throw new CallException(Reason.FORBIDDEN, MSG_VIDEO_NOT_ALLOWED);
        }
        requireMember(command.groupId(), command.startedBy());
        List<UUID> chosen = command.memberIds() == null ? null : chosenMembers(command);
        if (callRepository.findOpenCall(command.groupId()).isPresent()) {
            throw new CallException(Reason.CONFLICT, MSG_CALL_IN_PROGRESS);
        }

        CallEntity unsaved = new CallEntity(
                command.groupId(),
                "call-" + UUID.randomUUID(),
                command.type(),
                command.startedBy(),
                command.region(),
                command.orgId(),
                command.eventId(),
                now()
        );
        CallEntity call = insert(chosen == null ? unsaved : unsaved.ringingOnlySome());
        createRoom(call, rules.maxParticipants());
        presence.callStarted(call.getId(), Duration.ofMinutes(rules.maxDurationMinutes()));
        if (chosen == null) {
            ring(call);
            if (ringRecorder != null) {
                ringRecorder.callStarted(call);
            }
        } else {
            // Kept before ringing: the first decline already asks who was rung.
            if (ringRecorder != null) {
                ringRecorder.callStarted(call, chosen);
            }
            ringOnly(call, chosen);
        }
        chatAnnouncer.callStarted(call);

        log.info("Call {} started in group {} by {} ({}, room {})",
                call.getId(), call.getGroupId(), call.getStartedBy(), call.getType(), call.getRoomName());
        return CallDto.from(call);
    }

    /**
     * Starts a 1:1 personal call with {@code targetUserId}. Exactly two participants are permitted,
     * only the callee is rung, and callers must share at least one group without either blocking
     * the other.
     */
    public CallDto startDirectCall(CurrentUser caller, UUID targetUserId, CallType type, UUID conversationId) {
        if (!directCallsEnabled) {
            throw new CallException(Reason.NOT_FOUND, "Direct calls are switched off");
        }
        if (targetUserId == null || caller.userId().equals(targetUserId)) {
            throw new IllegalArgumentException("You cannot call yourself");
        }
        EffectiveCallRules rules = ruleService.getEffectiveRules(caller.orgId(), caller.region());
        if (!rules.callsEnabled()) {
            throw new CallException(Reason.FORBIDDEN, MSG_CALLS_DISABLED);
        }
        if (!rules.directCallsEnabled()) {
            throw new CallException(Reason.FORBIDDEN, MSG_DIRECT_CALLS_DISABLED);
        }
        if (type == CallType.VIDEO && !rules.videoAllowed()) {
            throw new CallException(Reason.FORBIDDEN, MSG_VIDEO_NOT_ALLOWED);
        }
        requireDirectCallAllowed(caller.userId(), targetUserId);
        if (callRepository.findOpenDirectCall(caller.userId(), targetUserId).isPresent()) {
            throw new CallException(Reason.CONFLICT, MSG_DIRECT_CALL_IN_PROGRESS);
        }

        CallEntity call = insert(CallEntity.direct(
                caller.userId(),
                targetUserId,
                conversationId,
                "call-" + UUID.randomUUID(),
                type,
                caller.region(),
                caller.orgId(),
                now()
        ));
        createRoom(call, 2);
        presence.callStarted(call.getId(), Duration.ofMinutes(rules.maxDurationMinutes()));
        ring(call);
        if (ringRecorder != null) {
            ringRecorder.callStarted(call);
        }
        chatAnnouncer.callStarted(call);

        log.info("Direct call {} started by {} to {} ({}, room {})",
                call.getId(), call.getStartedBy(), call.getTargetUserId(), call.getType(), call.getRoomName());
        return CallDto.from(call);
    }

    /**
     * Returns an open 1:1 call between {@code actorId} and {@code targetUserId}, if any.
     */
    public Optional<ActiveCallDto> getActiveDirectCall(UUID actorId, UUID targetUserId) {
        if (!directCallsEnabled) {
            throw new CallException(Reason.NOT_FOUND, "Direct calls are switched off");
        }
        if (targetUserId == null || actorId.equals(targetUserId)) {
            return Optional.empty();
        }
        return callRepository.findOpenDirectCall(actorId, targetUserId)
                .map(call -> ActiveCallDto.of(CallDto.from(call), presence.participantIds(call.getId())));
    }

    /**
     * Returns the group's ringing or active call, if there is one, with who is in it now (from the
     * Redis participant set).
     *
     * @throws CallException FORBIDDEN if the user is not a member, UNAVAILABLE if that cannot be checked
     */
    public Optional<ActiveCallDto> getActiveCall(UUID groupId, UUID userId) {
        requireMember(groupId, userId);
        return callRepository.findOpenCall(groupId)
                .map(call -> ActiveCallDto.of(CallDto.from(call), presence.participantIds(call.getId())));
    }

    /**
     * Lists every ringing or active call across all groups, newest first, with who is in each one
     * now. For admins only: nothing here checks membership.
     *
     * @param limit how many calls to return, brought into 1 to {@value #MAX_ADMIN_CALLS}
     */
    public AdminCallsResponse listOpenCalls(int limit) {
        int size = Math.clamp(limit, 1, MAX_ADMIN_CALLS);
        List<AdminCallDto> items = callRepository.findByStatusNot(CallStatus.ENDED, PageRequest.of(0, size, NEWEST_FIRST))
                .stream()
                .map(call -> AdminCallDto.of(call, presence.participantIds(call.getId())))
                .toList();
        return new AdminCallsResponse(items, callRepository.countByStatusNot(CallStatus.ENDED));
    }

    /**
     * Returns the group's ringing or active call, if there is one, without checking who asks. Only
     * for other services, over mTLS (the {@code GetActiveCall} gRPC method).
     */
    public Optional<CallDto> findOpenCall(UUID groupId) {
        return callRepository.findOpenCall(groupId).map(CallDto::from);
    }

    private void requireMember(UUID groupId, UUID userId) {
        boolean member;
        try {
            member = groupService.isMember(groupId, userId);
        } catch (GroupServiceException ex) {
            log.warn("Could not check membership of {} in group {}", userId, groupId, ex);
            throw new CallException(Reason.UNAVAILABLE, MSG_GROUP_UNAVAILABLE, ex);
        }
        if (!member) {
            throw new CallException(Reason.FORBIDDEN, MSG_NOT_MEMBER);
        }
    }

    /** The members the caller chose, without the caller. */
    private List<UUID> chosenMembers(StartCallCommand command) {
        if (!chooseMembersEnabled) {
            throw new CallException(Reason.NOT_FOUND, "Calling some members is switched off");
        }
        List<UUID> chosen = command.memberIds().stream().distinct()
                .filter(member -> !member.equals(command.startedBy()))
                .toList();
        Set<UUID> members;
        try {
            members = groupService.getMemberIds(command.groupId());
        } catch (GroupServiceException ex) {
            log.warn("Could not list the members of group {}", command.groupId(), ex);
            throw new CallException(Reason.UNAVAILABLE, MSG_GROUP_UNAVAILABLE, ex);
        }
        if (chosen.isEmpty() || !members.containsAll(chosen)) {
            throw new IllegalArgumentException(MSG_CHOOSE_MEMBERS);
        }
        return chosen;
    }

    private void requireDirectCallAllowed(UUID callerId, UUID targetUserId) {
        GroupServiceClient.DirectContact contact;
        try {
            contact = groupService.canDirectCall(callerId, targetUserId);
        } catch (GroupServiceException ex) {
            log.warn("Could not check direct call permission between {} and {}", callerId, targetUserId, ex);
            throw new CallException(Reason.UNAVAILABLE, MSG_GROUP_UNAVAILABLE, ex);
        }
        if (contact.blocked()) {
            throw new CallException(Reason.FORBIDDEN, ErrorCodes.USER_BLOCKED, MSG_BLOCKED);
        }
        if (!contact.allowed()) {
            throw new CallException(Reason.FORBIDDEN, ErrorCodes.CALL_NOT_ALLOWED, MSG_CALL_NOT_ALLOWED);
        }
    }

    /** Commits the row. Losing the race for the open call slot is a conflict. */
    private CallEntity insert(CallEntity call) {
        try {
            return callRepository.saveAndFlush(call);
        } catch (DataIntegrityViolationException ex) {
            if (call.isDirect()) {
                if (callRepository.findOpenDirectCall(call.getStartedBy(), call.getTargetUserId()).isPresent()) {
                    throw new CallException(Reason.CONFLICT, MSG_DIRECT_CALL_IN_PROGRESS);
                }
            } else if (callRepository.findOpenCall(call.getGroupId()).isPresent()) {
                throw new CallException(Reason.CONFLICT, MSG_CALL_IN_PROGRESS);
            }
            throw ex;
        }
    }

    /** Without a room nobody can join, so the call is ended again and the caller may retry. */
    private void createRoom(CallEntity call, int maxParticipants) {
        Map<String, String> metadata = new LinkedHashMap<>();
        call.writeContextTo(metadata);
        metadata.put("type", call.getType().name());
        try {
            liveKit.createRoom(call.getRoomName(), maxParticipants, liveKitProperties.roomEmptyTimeout(), metadata);
        } catch (LiveKitException ex) {
            log.error("Could not create LiveKit room {} for call {}; ending the call", call.getRoomName(),
                    call.getId(), ex);
            call.end(now(), CallEndReason.ROOM_FAILED, null);
            callRepository.save(call);
            throw new CallException(Reason.UNAVAILABLE, MSG_LIVEKIT_UNAVAILABLE, ex);
        }
    }

    /**
     * PostgreSQL keeps microseconds and rounds the rest, so a finer time would come back different
     * from what the start of the call returned.
     */
    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }

    /** What a ring says about the call. */
    static Map<String, String> ringData(CallEntity call) {
        Map<String, String> data = new LinkedHashMap<>();
        call.writeContextTo(data);
        data.put("callType", call.getType().name());
        data.put("startedBy", call.getStartedBy().toString());
        if (call.getEventId() != null) {
            data.put("eventId", call.getEventId().toString());
        }
        return data;
    }

    static String ringTitle(CallEntity call) {
        return call.getType() == CallType.VIDEO ? "Incoming video call" : "Incoming audio call";
    }

    static String ringMessage(CallEntity call) {
        return call.isDirect() ? "Tap to answer" : "Tap to join the group call";
    }

    private void ringOnly(CallEntity call, List<UUID> userIds) {
        try {
            int rung = groupService.notifyUsers(userIds, RING_NOTIFICATION_TYPE, ringTitle(call), ringMessage(call),
                    ringData(call));
            log.debug("Call {} rang {} users", call.getId(), rung);
        } catch (GroupServiceException ex) {
            log.warn("Could not ring participants for call {}", call.getId(), ex);
        }
    }

    private void ring(CallEntity call) {
        if (call.isDirect()) {
            ringOnly(call, List.of(call.getTargetUserId()));
            return;
        }
        try {
            int rung = groupService.notifyGroup(call.getGroupId(), RING_NOTIFICATION_TYPE, ringTitle(call),
                    ringMessage(call), List.of(call.getStartedBy()), ringData(call));
            log.debug("Call {} rang {} members", call.getId(), rung);
        } catch (GroupServiceException ex) {
            log.warn("Could not ring participants for call {}", call.getId(), ex);
        }
    }
}
