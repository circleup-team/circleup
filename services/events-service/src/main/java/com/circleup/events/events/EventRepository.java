package com.circleup.events.events;

import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface EventRepository extends JpaRepository<EventEntity, UUID> {

    /** Reads the event and locks its row until the transaction ends: for edits, cancels and deletes. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select e from EventEntity e where e.id = :id")
    Optional<EventEntity> findByIdForUpdate(@Param("id") UUID id);

    /**
     * Reads the event and keeps it from changing until the transaction ends, without blocking other
     * readers: an RSVP waits for a running edit or cancel, but not for other RSVPs.
     */
    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("select e from EventEntity e where e.id = :id")
    Optional<EventEntity> findByIdForShare(@Param("id") UUID id);

    /**
     * The group's scheduled events that have not ended, locked until the transaction ends, in ID
     * order so that two callers lock them in the same order: for CancelGroupEvents.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("""
            select e from EventEntity e
            where e.groupId = :groupId
              and e.status = com.circleup.events.events.EventStatus.SCHEDULED
              and coalesce(e.endsAt, e.startsAt) > :now
            order by e.id
            """)
    List<EventEntity> findNotOverForUpdate(@Param("groupId") UUID groupId, @Param("now") Instant now);

    /** R-EVT-2: the group's scheduled events that have not started yet. */
    @Query("""
            select count(e) from EventEntity e
            where e.groupId = :groupId
              and e.status = com.circleup.events.events.EventStatus.SCHEDULED
              and e.startsAt > :now
            """)
    long countUpcoming(@Param("groupId") UUID groupId, @Param("now") Instant now);

    /** Events of the group that have not ended, cancelled ones included, soonest first. */
    @Query("""
            select e from EventEntity e
            where e.groupId = :groupId and coalesce(e.endsAt, e.startsAt) > :now
            order by e.startsAt asc, e.id asc
            """)
    Page<EventEntity> findUpcoming(@Param("groupId") UUID groupId, @Param("now") Instant now, Pageable pageable);

    /** Events of the group that have ended, cancelled ones included, latest first. */
    @Query("""
            select e from EventEntity e
            where e.groupId = :groupId and coalesce(e.endsAt, e.startsAt) <= :now
            order by e.startsAt desc, e.id desc
            """)
    Page<EventEntity> findPast(@Param("groupId") UUID groupId, @Param("now") Instant now, Pageable pageable);

    /** Scheduled events that have not ended and that the user answered GOING or MAYBE, soonest first. */
    @Query(value = """
            select e from EventEntity e, EventRsvpEntity r
            where r.eventId = e.id and r.userId = :userId
              and r.response in (com.circleup.events.events.RsvpResponse.GOING,
                                 com.circleup.events.events.RsvpResponse.MAYBE)
              and e.status = com.circleup.events.events.EventStatus.SCHEDULED
              and coalesce(e.endsAt, e.startsAt) > :now
            order by e.startsAt asc, e.id asc
            """,
            countQuery = """
            select count(e) from EventEntity e, EventRsvpEntity r
            where r.eventId = e.id and r.userId = :userId
              and r.response in (com.circleup.events.events.RsvpResponse.GOING,
                                 com.circleup.events.events.RsvpResponse.MAYBE)
              and e.status = com.circleup.events.events.EventStatus.SCHEDULED
              and coalesce(e.endsAt, e.startsAt) > :now
            """)
    Page<EventEntity> findUpcomingAttendedBy(@Param("userId") UUID userId, @Param("now") Instant now,
                                             Pageable pageable);

    /**
     * Moves the event's reminders with its new start time, which must already be flushed. A
     * reminder that was sent but now falls due later is sent again.
     */
    @Modifying(flushAutomatically = true)
    @Query(value = """
            UPDATE event_reminders r
            SET remind_at = e.starts_at - make_interval(mins => r.offset_minutes),
                sent_at = CASE WHEN e.starts_at - make_interval(mins => r.offset_minutes) > :now
                               THEN NULL ELSE r.sent_at END
            FROM events e
            WHERE e.id = r.event_id AND r.event_id = :eventId
            """, nativeQuery = true)
    int rescheduleReminders(@Param("eventId") UUID eventId, @Param("now") Instant now);

    /** Drops the reminders of the event that have not gone out yet. */
    @Modifying
    @Query(value = "DELETE FROM event_reminders WHERE event_id = :eventId AND sent_at IS NULL", nativeQuery = true)
    int deleteUnsentReminders(@Param("eventId") UUID eventId);

    /** The IDs of the reminders of these events that have not gone out yet. */
    @Query(value = "SELECT CAST(id AS VARCHAR) FROM event_reminders WHERE event_id IN (:eventIds) AND sent_at IS NULL",
            nativeQuery = true)
    List<String> findUnsentReminderIds(@Param("eventIds") Collection<UUID> eventIds);

    /** Drops the reminders of these events that have not gone out yet. */
    @Modifying
    @Query(value = "DELETE FROM event_reminders WHERE event_id IN (:eventIds) AND sent_at IS NULL", nativeQuery = true)
    int deleteUnsentRemindersOfEvents(@Param("eventIds") Collection<UUID> eventIds);
}
