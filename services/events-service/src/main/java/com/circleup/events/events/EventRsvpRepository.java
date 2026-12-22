package com.circleup.events.events;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface EventRsvpRepository extends JpaRepository<EventRsvpEntity, EventRsvpEntity.Key> {

    /** Records the member's answer, replacing any earlier one. Two answers at once cannot both insert. */
    @Modifying
    @Query(value = """
            INSERT INTO event_rsvps (event_id, user_id, response, responded_at)
            VALUES (:eventId, :userId, :response, :respondedAt)
            ON CONFLICT (event_id, user_id)
            DO UPDATE SET response = EXCLUDED.response, responded_at = EXCLUDED.responded_at
            """, nativeQuery = true)
    int upsert(
            @Param("eventId") UUID eventId,
            @Param("userId") UUID userId,
            @Param("response") String response,
            @Param("respondedAt") Instant respondedAt);

    @Modifying
    @Query("delete from EventRsvpEntity r where r.eventId = :eventId and r.userId = :userId")
    int deleteAnswer(@Param("eventId") UUID eventId, @Param("userId") UUID userId);

    /** How many members gave each answer, per event. Answers nobody gave have no row. */
    @Query("""
            select r.eventId as eventId, r.response as response, count(r) as total
            from EventRsvpEntity r
            where r.eventId in :eventIds
            group by r.eventId, r.response
            """)
    List<RsvpCountRow> countByResponse(@Param("eventIds") Collection<UUID> eventIds);

    List<EventRsvpEntity> findByUserIdAndEventIdIn(UUID userId, Collection<UUID> eventIds);

    List<EventRsvpEntity> findByEventIdOrderByRespondedAtAscUserIdAsc(UUID eventId);

    /** The members who answered GOING or MAYBE: those who get the event's reminders. */
    @Query("""
            select r.userId from EventRsvpEntity r
            where r.eventId = :eventId
              and r.response in (com.circleup.events.events.RsvpResponse.GOING,
                                 com.circleup.events.events.RsvpResponse.MAYBE)
            order by r.userId
            """)
    List<UUID> findAttendeeIds(@Param("eventId") UUID eventId);

    interface RsvpCountRow {
        UUID getEventId();

        RsvpResponse getResponse();

        long getTotal();
    }
}
