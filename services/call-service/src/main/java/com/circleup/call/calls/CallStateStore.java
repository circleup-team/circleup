package com.circleup.call.calls;

import com.circleup.call.exception.CallException;
import com.circleup.call.exception.CallException.Reason;
import java.time.Instant;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * The database side of joining, declining, leaving and ending a call. Each method is one short
 * transaction that first locks the call's row, so two changes to the same call never interleave:
 * the last person leaving and someone joining, or a join and the end of the call, are decided in
 * the order they reach the database.
 *
 * <p>Nothing here talks to Group Service or LiveKit; {@link CallLifecycleService} does that before
 * or after.
 */
@Component
public class CallStateStore {

    static final String MSG_CALL_NOT_FOUND = "Call not found";
    static final String MSG_CALL_ENDED = "This call has ended";
    static final String MSG_CALL_FULL = "This call is full";
    static final String MSG_NOT_IN_CALL = "You are not in this call";
    static final String MSG_VIDEO_NOT_ALLOWED = "Video is not allowed in this call";
    static final String MSG_RING_NOT_IN_CALL = "Join the call to ring someone";
    static final String MSG_CALLER_CANNOT_DECLINE = "You started this call. End it instead";
    static final String MSG_IN_CALL_CANNOT_DECLINE = "You are in this call. Leave it instead";

    private final CallRepository calls;
    private final CallParticipantRepository participants;
    private final CallDeclineRepository declines;
    private final CallRingStore rings;

    public CallStateStore(
            CallRepository calls,
            CallParticipantRepository participants,
            CallDeclineRepository declines,
            CallRingStore rings
    ) {
        this.calls = calls;
        this.participants = participants;
        this.declines = declines;
        this.rings = rings;
    }

    /** The user's stay in the call after joining it. */
    public record Joined(CallEntity call, CallParticipantEntity participant) {
    }

    /**
     * @param ended      whether this change ended the call
     * @param changed    false if there was nothing to do (already declined, not in the call, already ended)
     */
    public record Outcome(CallEntity call, boolean changed, boolean ended) {
    }

    /** Read-only view of a call and the people in it. */
    @Transactional(readOnly = true)
    public Optional<CallDetailsDto> details(UUID callId) {
        return calls.findById(callId).map(call -> new CallDetailsDto(
                CallDto.from(call),
                participants.findByCallIdAndLeftAtIsNullOrderByJoinedAtAsc(callId).stream()
                        .map(ParticipantDto::from)
                        .toList(),
                rings.findAway(callId)));
    }

    /**
     * Puts the user into the call (FR-CALL-03). Someone who is already in it, for example after
     * reloading the page, keeps their stay; only the media state they ask for changes.
     *
     * @param maxParticipants R-CALL-2 for the call
     * @param videoPermitted  whether this user may turn the camera on in this call
     * @throws CallException NOT_FOUND, CONFLICT if the call has ended or is full, FORBIDDEN if
     *                       video is asked for but not permitted
     */
    @Transactional
    public Joined join(UUID callId, UUID userId, JoinCallRequest request, int maxParticipants,
                       boolean videoPermitted, Instant now) {
        CallEntity call = lock(callId);
        if (call.isEnded()) {
            throw new CallException(Reason.CONFLICT, MSG_CALL_ENDED);
        }
        if (Boolean.TRUE.equals(request.videoOn()) && !videoPermitted) {
            throw new CallException(Reason.FORBIDDEN, MSG_VIDEO_NOT_ALLOWED);
        }

        Optional<CallParticipantEntity> present = participants.findByCallIdAndUserIdAndLeftAtIsNull(callId, userId);
        CallParticipantEntity participant;
        if (present.isPresent()) {
            participant = present.get();
            applyMedia(participant, request.muted(), request.videoOn());
            if (!videoPermitted) {
                // Video may have been turned off by an admin since they first joined.
                participant.setVideoOn(false);
            }
        } else {
            if (participants.countByCallIdAndLeftAtIsNull(callId) >= maxParticipants) {
                throw new CallException(Reason.CONFLICT, MSG_CALL_FULL);
            }
            boolean muted = Boolean.TRUE.equals(request.muted());
            boolean videoOn = request.videoOn() != null ? request.videoOn() : videoPermitted;
            participant = participants.save(new CallParticipantEntity(callId, userId, now, muted, videoOn));
            // Answering after all: the decline no longer counts towards "everyone declined".
            declines.deleteById(new CallDeclineEntity.Key(callId, userId));
        }
        if (!userId.equals(call.getStartedBy())) {
            call.answer();
        }
        return new Joined(call, participant);
    }

    /**
     * Records that the user turned down the ring (FR-CALL-04). The call ends when it is still
     * ringing and every member other than the caller has declined, or every one of those the
     * caller chose.
     *
     * @param memberIds the group's members, or null if they could not be fetched; then the call
     *                  is never ended here
     * @throws CallException NOT_FOUND, CONFLICT if the user started the call or is in it
     */
    @Transactional
    public Outcome decline(UUID callId, UUID userId, Set<UUID> memberIds, Instant now) {
        CallEntity call = lock(callId);
        if (call.isEnded()) {
            return new Outcome(call, false, false);
        }
        // The caller is only ever rung by the others, after leaving a call that goes on.
        if (userId.equals(call.getStartedBy()) && !rings.findUserIds(callId).contains(userId)) {
            throw new CallException(Reason.CONFLICT, MSG_CALLER_CANNOT_DECLINE);
        }
        if (participants.findByCallIdAndUserIdAndLeftAtIsNull(callId, userId).isPresent()) {
            throw new CallException(Reason.CONFLICT, MSG_IN_CALL_CANNOT_DECLINE);
        }

        CallDeclineEntity.Key key = new CallDeclineEntity.Key(callId, userId);
        boolean recorded = !declines.existsById(key);
        if (recorded) {
            declines.saveAndFlush(new CallDeclineEntity(callId, userId, now));
        }

        if (call.getStatus() == CallStatus.RINGING && memberIds != null) {
            Set<UUID> others = new HashSet<>(memberIds);
            others.remove(call.getStartedBy());
            if (!call.ringsEveryone()) {
                others.retainAll(rings.findUserIds(callId));
            }
            if (!others.isEmpty() && declines.findUserIdsByCallId(callId).containsAll(others)) {
                end(call, CallEndReason.EVERYONE_DECLINED, null, now);
                return new Outcome(call, recorded, true);
            }
        }
        return new Outcome(call, recorded, false);
    }

    /**
     * Notes that someone in the call rings others again. Their decline no longer counts, and a call
     * that nobody has answered keeps ringing for another full ring.
     *
     * @param rungAfter those rung later than this are left alone, so that phones are not rung in a row
     * @return whom to ring: {@code targets} without those in the call and those rung just now
     * @throws CallException NOT_FOUND, CONFLICT if the call has ended or the user is not in it
     */
    @Transactional
    public List<UUID> ringAgain(UUID callId, UUID userId, Collection<UUID> targets, Instant rungAfter, Instant now) {
        CallEntity call = lock(callId);
        if (call.isEnded()) {
            throw new CallException(Reason.CONFLICT, MSG_CALL_ENDED);
        }
        Set<UUID> present = new HashSet<>();
        participants.findByCallIdAndLeftAtIsNullOrderByJoinedAtAsc(callId)
                .forEach(participant -> present.add(participant.getUserId()));
        if (!present.contains(userId)) {
            throw new CallException(Reason.CONFLICT, MSG_RING_NOT_IN_CALL);
        }
        // Someone who has declined that ring, or answered it and left, may be rung again at once.
        Set<UUID> justRung = rings.findAway(callId).stream()
                .filter(away -> away.stillRingingAfter(rungAfter))
                .map(AwayMemberDto::userId)
                .collect(Collectors.toSet());
        List<UUID> ringing = targets.stream().distinct()
                .filter(target -> !present.contains(target) && !justRung.contains(target))
                .toList();
        if (!ringing.isEmpty()) {
            declines.deleteAllById(ringing.stream().map(target -> new CallDeclineEntity.Key(callId, target)).toList());
            rings.save(callId, ringing, now);
            call.rungAgain(now);
        }
        return ringing;
    }

    /**
     * Takes the user out of the call (FR-CALL-05). The call ends when nobody is left in it.
     *
     * @return changed is false if the user was not in the call
     * @throws CallException NOT_FOUND
     */
    @Transactional
    public Outcome leave(UUID callId, UUID userId, Instant now) {
        CallEntity call = lock(callId);
        List<CallParticipantEntity> present = participants.findByCallIdAndLeftAtIsNullOrderByJoinedAtAsc(callId);
        Optional<CallParticipantEntity> mine = present.stream()
                .filter(participant -> participant.getUserId().equals(userId))
                .findFirst();
        if (mine.isEmpty()) {
            return new Outcome(call, false, false);
        }
        mine.get().leave(now);
        if (!call.isEnded() && present.size() == 1) {
            call.end(now, CallEndReason.EVERYONE_LEFT, null);
            return new Outcome(call, true, true);
        }
        return new Outcome(call, true, false);
    }

    /**
     * Ends the call for everyone (FR-CALL-06). Whether the user may do so is checked by the caller.
     *
     * @return changed is false if the call had already ended
     * @throws CallException NOT_FOUND
     */
    @Transactional
    public Outcome endByUser(UUID callId, UUID userId, Instant now) {
        CallEntity call = lock(callId);
        if (call.isEnded()) {
            return new Outcome(call, false, false);
        }
        end(call, CallEndReason.ENDED_BY_USER, userId, now);
        return new Outcome(call, true, true);
    }

    /**
     * Ends the call for the auto-end job. A call that rang without an answer ends only if it is
     * still ringing now that its row is locked: someone may have answered since the job looked.
     *
     * @param reason {@link CallEndReason#NO_ANSWER} or {@link CallEndReason#MAX_DURATION}
     * @return changed is false if there was nothing to end
     * @throws CallException NOT_FOUND
     */
    @Transactional
    public Outcome endAutomatically(UUID callId, CallEndReason reason, Instant now) {
        if (reason != CallEndReason.NO_ANSWER && reason != CallEndReason.MAX_DURATION) {
            throw new IllegalArgumentException("Not a reason to end a call automatically: " + reason);
        }
        CallEntity call = lock(callId);
        if (call.isEnded() || (reason == CallEndReason.NO_ANSWER && call.getStatus() != CallStatus.RINGING)) {
            return new Outcome(call, false, false);
        }
        end(call, reason, null, now);
        return new Outcome(call, true, true);
    }

    /**
     * Changes the user's microphone and camera state (FR-CALL-07). A null value is left as it is.
     *
     * @throws CallException NOT_FOUND, CONFLICT if the call has ended or the user is not in it,
     *                       FORBIDDEN if the camera is turned on where video is not permitted
     */
    @Transactional
    public CallParticipantEntity updateMedia(UUID callId, UUID userId, Boolean muted, Boolean videoOn,
                                             boolean videoPermitted) {
        CallEntity call = lock(callId);
        if (call.isEnded()) {
            throw new CallException(Reason.CONFLICT, MSG_CALL_ENDED);
        }
        CallParticipantEntity participant = participants.findByCallIdAndUserIdAndLeftAtIsNull(callId, userId)
                .orElseThrow(() -> new CallException(Reason.CONFLICT, MSG_NOT_IN_CALL));
        if (Boolean.TRUE.equals(videoOn) && !videoPermitted) {
            throw new CallException(Reason.FORBIDDEN, MSG_VIDEO_NOT_ALLOWED);
        }
        applyMedia(participant, muted, videoOn);
        return participant;
    }

    private CallEntity lock(UUID callId) {
        return calls.findByIdForUpdate(callId)
                .orElseThrow(() -> new CallException(Reason.NOT_FOUND, MSG_CALL_NOT_FOUND));
    }

    /** Ends the call and closes the stay of everyone still in it. */
    private void end(CallEntity call, CallEndReason reason, UUID endedBy, Instant now) {
        call.end(now, reason, endedBy);
        participants.findByCallIdAndLeftAtIsNullOrderByJoinedAtAsc(call.getId())
                .forEach(participant -> participant.leave(now));
    }

    private static void applyMedia(CallParticipantEntity participant, Boolean muted, Boolean videoOn) {
        if (muted != null) {
            participant.setMuted(muted);
        }
        if (videoOn != null) {
            participant.setVideoOn(videoOn);
        }
    }
}
