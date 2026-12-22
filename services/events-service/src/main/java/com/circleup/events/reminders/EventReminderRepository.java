package com.circleup.events.reminders;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface EventReminderRepository extends JpaRepository<EventReminderEntity, UUID> {

    /** The event's reminders, the earliest first. */
    List<EventReminderEntity> findByEventIdOrderByRemindAtAscIdAsc(UUID eventId);

    @Query("select r.id from EventReminderEntity r where r.eventId = :eventId")
    List<UUID> findIdsByEventId(@Param("eventId") UUID eventId);

    /** R-EVT-3: reminders the event has, sent ones included. */
    long countByEventId(UUID eventId);

    boolean existsByEventIdAndOffsetMinutes(UUID eventId, int offsetMinutes);

    @Modifying
    @Query("delete from EventReminderEntity r where r.id = :id and r.eventId = :eventId")
    int deleteByIdAndEventId(@Param("id") UUID id, @Param("eventId") UUID eventId);

    /**
     * Locks the reminder's event for share until the transaction ends, so that it cannot be edited
     * or cancelled meanwhile, without blocking other readers.
     *
     * @return the event's ID; empty if there is no such reminder
     */
    @Query(value = """
            SELECT CAST(e.id AS VARCHAR) FROM events e JOIN event_reminders r ON r.event_id = e.id
            WHERE r.id = :id
            FOR SHARE OF e
            """, nativeQuery = true)
    Optional<String> lockEventIdOf(@Param("id") UUID id);

    default Optional<UUID> lockEventOf(UUID id) {
        return lockEventIdOf(id).map(UUID::fromString);
    }

    /**
     * Marks the reminder sent if it is due and nobody has sent it yet. Only one caller can win, so
     * the reminder job may run on several instances at once.
     *
     * @return 1 if this caller claimed the reminder, else 0
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = """
            UPDATE event_reminders SET sent_at = :now
            WHERE id = :id AND sent_at IS NULL AND remind_at <= :now
            """, nativeQuery = true)
    int markSent(@Param("id") UUID id, @Param("now") Instant now);

    /**
     * Undoes {@link #markSent} after the notification could not be sent, so the next run tries
     * again. Does nothing if the reminder has changed since, for example because its event moved.
     */
    @Modifying
    @Query(value = "UPDATE event_reminders SET sent_at = NULL WHERE id = :id AND sent_at = :claimedAt",
            nativeQuery = true)
    int release(@Param("id") UUID id, @Param("claimedAt") Instant claimedAt);

    /**
     * Reminders not sent yet, by due time, after the given one: a page of the rebuild of the Redis
     * schedule.
     */
    @Query(value = """
            SELECT * FROM event_reminders
            WHERE sent_at IS NULL AND (remind_at, id) > (:afterRemindAt, :afterId)
            ORDER BY remind_at, id
            LIMIT :limit
            """, nativeQuery = true)
    List<EventReminderEntity> findUnsentAfter(
            @Param("afterRemindAt") Instant afterRemindAt,
            @Param("afterId") UUID afterId,
            @Param("limit") int limit);
}
