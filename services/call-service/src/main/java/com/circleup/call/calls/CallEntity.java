package com.circleup.call.calls;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;

/**
 * Row of the {@code calls} table in {@code call_db}. A group has at most one call that has not
 * ended (index {@code uk_calls_one_open_per_group}).
 */
@Entity
@Table(name = "calls")
public class CallEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Enumerated(EnumType.STRING)
    @Column(name = "call_scope", nullable = false, updatable = false, length = 16)
    private CallScope callScope;

    @Column(name = "group_id", updatable = false)
    private UUID groupId;

    @Column(name = "target_user_id", updatable = false)
    private UUID targetUserId;

    @Column(name = "conversation_id", updatable = false)
    private UUID conversationId;

    @Column(name = "room_name", nullable = false, updatable = false, length = 128)
    private String roomName;

    @Enumerated(EnumType.STRING)
    @Column(name = "type", nullable = false, updatable = false, length = 16)
    private CallType type;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 16)
    private CallStatus status;

    @Column(name = "started_by", nullable = false, updatable = false)
    private UUID startedBy;

    @Column(name = "region", nullable = false, updatable = false, length = 64)
    private String region;

    @Column(name = "org_id", updatable = false, length = 128)
    private String orgId;

    @Column(name = "event_id", updatable = false)
    private UUID eventId;

    @Column(name = "started_at", nullable = false, updatable = false)
    private Instant startedAt;

    @Column(name = "ended_at")
    private Instant endedAt;

    @Enumerated(EnumType.STRING)
    @Column(name = "end_reason", length = 32)
    private CallEndReason endReason;

    /** Set only when {@link #endReason} is {@link CallEndReason#ENDED_BY_USER}. */
    @Column(name = "ended_by")
    private UUID endedBy;

    /** False when the caller chose whom to ring. */
    @Column(name = "rings_everyone", nullable = false, updatable = false)
    private boolean ringsEveryone = true;

    /** When someone in the call last rang again; null if nobody did. */
    @Column(name = "last_rung_at")
    private Instant lastRungAt;

    protected CallEntity() {
        // For JPA.
    }

    /** A new group call, ringing. */
    public CallEntity(
            UUID groupId,
            String roomName,
            CallType type,
            UUID startedBy,
            String region,
            String orgId,
            UUID eventId,
            Instant startedAt
    ) {
        this.callScope = CallScope.GROUP;
        this.groupId = groupId;
        this.targetUserId = null;
        this.conversationId = null;
        this.roomName = roomName;
        this.type = type;
        this.status = CallStatus.RINGING;
        this.startedBy = startedBy;
        this.region = region;
        this.orgId = orgId;
        this.eventId = eventId;
        this.startedAt = startedAt;
    }

    /** Only the members the caller chose are rung. For a call that is not saved yet. */
    CallEntity ringingOnlySome() {
        this.ringsEveryone = false;
        return this;
    }

    /** A new 1:1 personal call, ringing only the peer. */
    public static CallEntity direct(
            UUID startedBy,
            UUID targetUserId,
            UUID conversationId,
            String roomName,
            CallType type,
            String region,
            String orgId,
            Instant startedAt
    ) {
        CallEntity entity = new CallEntity();
        entity.callScope = CallScope.DIRECT;
        entity.groupId = null;
        entity.targetUserId = targetUserId;
        entity.conversationId = conversationId;
        entity.roomName = roomName;
        entity.type = type;
        entity.status = CallStatus.RINGING;
        entity.startedBy = startedBy;
        entity.region = region;
        entity.orgId = orgId;
        entity.eventId = null;
        entity.startedAt = startedAt;
        return entity;
    }

    public boolean isDirect() {
        return callScope == CallScope.DIRECT;
    }

    public boolean isParticipant(UUID userId) {
        return userId != null && (userId.equals(startedBy) || userId.equals(targetUserId));
    }

    /** Writes shared call identity and scope fields into room/token metadata or notifications. */
    public void writeContextTo(Map<String, String> target) {
        target.put("callId", id.toString());
        if (isDirect()) {
            target.put("callScope", CallScope.DIRECT.name());
            if (targetUserId != null) {
                target.put("targetUserId", targetUserId.toString());
            }
            return;
        }
        if (groupId != null) {
            target.put("groupId", groupId.toString());
        }
    }

    public boolean ringsEveryone() {
        return ringsEveryone;
    }

    public void rungAgain(Instant now) {
        this.lastRungAt = now;
    }

    /** When the phones last started ringing. */
    public Instant getRungAt() {
        return lastRungAt == null ? startedAt : lastRungAt;
    }

    public boolean isEnded() {
        return status == CallStatus.ENDED;
    }

    /** Someone other than the caller joined. Does nothing unless the call is ringing. */
    public void answer() {
        if (status == CallStatus.RINGING) {
            status = CallStatus.ACTIVE;
        }
    }

    /**
     * @param endedBy who pressed "end"; only for {@link CallEndReason#ENDED_BY_USER}, otherwise null
     * @throws IllegalStateException if the call has already ended
     */
    public void end(Instant now, CallEndReason reason, UUID endedBy) {
        if (isEnded()) {
            throw new IllegalStateException("Call " + id + " has already ended");
        }
        if ((endedBy != null) != (reason == CallEndReason.ENDED_BY_USER)) {
            throw new IllegalArgumentException("endedBy is set exactly when a user ended the call");
        }
        status = CallStatus.ENDED;
        endedAt = now;
        endReason = reason;
        this.endedBy = endedBy;
    }

    public UUID getId() {
        return id;
    }

    public CallScope getCallScope() {
        return callScope != null ? callScope : CallScope.GROUP;
    }

    public UUID getGroupId() {
        return groupId;
    }

    public UUID getTargetUserId() {
        return targetUserId;
    }

    public UUID getConversationId() {
        return conversationId;
    }

    public String getRoomName() {
        return roomName;
    }

    public CallType getType() {
        return type;
    }

    public CallStatus getStatus() {
        return status;
    }

    public UUID getStartedBy() {
        return startedBy;
    }

    public String getRegion() {
        return region;
    }

    public String getOrgId() {
        return orgId;
    }

    public UUID getEventId() {
        return eventId;
    }

    public Instant getStartedAt() {
        return startedAt;
    }

    public Instant getEndedAt() {
        return endedAt;
    }

    public CallEndReason getEndReason() {
        return endReason;
    }

    public UUID getEndedBy() {
        return endedBy;
    }
}
