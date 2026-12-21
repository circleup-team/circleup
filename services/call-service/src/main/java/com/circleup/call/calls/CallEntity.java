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

    @Column(name = "group_id", nullable = false, updatable = false)
    private UUID groupId;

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

    protected CallEntity() {
        // For JPA.
    }

    /** A new call, ringing. */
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
        this.groupId = groupId;
        this.roomName = roomName;
        this.type = type;
        this.status = CallStatus.RINGING;
        this.startedBy = startedBy;
        this.region = region;
        this.orgId = orgId;
        this.eventId = eventId;
        this.startedAt = startedAt;
    }

    public void end(Instant now) {
        status = CallStatus.ENDED;
        endedAt = now;
    }

    public UUID getId() {
        return id;
    }

    public UUID getGroupId() {
        return groupId;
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
}
