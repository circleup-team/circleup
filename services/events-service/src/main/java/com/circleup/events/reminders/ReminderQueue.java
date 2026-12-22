package com.circleup.events.reminders;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ZSetOperations.TypedTuple;
import org.springframework.stereotype.Component;

/**
 * The schedule of reminders not sent yet: a Redis sorted set at {@link #KEY}, with the reminder ID
 * as member and its due time in epoch milliseconds as score. The reminder job reads the members
 * whose score has passed instead of scanning the database.
 *
 * <p>{@code event_reminders} stays the record: a member only says "look at this reminder at this
 * time". So writes here are best effort. One that fails is logged and repaired by
 * {@link ReminderDispatcher#resync()}; a member left behind by a deleted or moved reminder is
 * dropped or moved when it comes due. The key has no TTL: it is not a cache, and Redis's
 * {@code volatile-lru} policy only evicts keys that have one.
 */
@Component
public class ReminderQueue {

    public static final String KEY = "circleup:events:reminders:due";

    private static final Logger log = LoggerFactory.getLogger(ReminderQueue.class);

    private final StringRedisTemplate redis;

    public ReminderQueue(StringRedisTemplate redis) {
        this.redis = redis;
    }

    /** Adds the reminder, or moves it to a new due time. Best effort. */
    public void schedule(UUID reminderId, Instant remindAt) {
        try {
            redis.opsForZSet().add(KEY, reminderId.toString(), score(remindAt));
        } catch (RuntimeException ex) {
            log.warn("Could not schedule reminder {} in Redis; the next resync adds it", reminderId, ex);
        }
    }

    /**
     * Adds or moves many reminders in one command.
     *
     * @throws RuntimeException if Redis cannot be reached
     */
    public void scheduleAll(Collection<EventReminderEntity> reminders) {
        if (reminders.isEmpty()) {
            return;
        }
        Set<TypedTuple<String>> members = new HashSet<>();
        for (EventReminderEntity reminder : reminders) {
            members.add(TypedTuple.of(reminder.getId().toString(), score(reminder.getRemindAt())));
        }
        redis.opsForZSet().add(KEY, members);
    }

    /** Takes the reminders off the schedule. Best effort. */
    public void unschedule(Collection<UUID> reminderIds) {
        if (reminderIds.isEmpty()) {
            return;
        }
        try {
            redis.opsForZSet().remove(KEY, reminderIds.stream().map(UUID::toString).toArray());
        } catch (RuntimeException ex) {
            log.warn("Could not unschedule reminders {} in Redis; they are dropped when due", reminderIds, ex);
        }
    }

    /**
     * Reminders due by {@code now}, the earliest first.
     *
     * @param skip  how many of the earliest to pass over
     * @param limit at most this many
     * @throws RuntimeException if Redis cannot be reached
     */
    public List<UUID> due(Instant now, long skip, long limit) {
        Set<String> members = redis.opsForZSet().rangeByScore(KEY, Double.NEGATIVE_INFINITY, score(now), skip, limit);
        if (members == null || members.isEmpty()) {
            return List.of();
        }
        List<UUID> ids = new ArrayList<>(members.size());
        for (String member : members) {
            try {
                ids.add(UUID.fromString(member));
            } catch (IllegalArgumentException ex) {
                // Not written here. Removed, so that it cannot sit at the head of the queue forever.
                log.warn("Removing '{}' from {}: not a reminder ID", member, KEY);
                redis.opsForZSet().remove(KEY, member);
            }
        }
        return ids;
    }

    /** How many reminders are scheduled, due or not. */
    public long size() {
        Long size = redis.opsForZSet().zCard(KEY);
        return size == null ? 0 : size;
    }

    static double score(Instant at) {
        return at.toEpochMilli();
    }
}
