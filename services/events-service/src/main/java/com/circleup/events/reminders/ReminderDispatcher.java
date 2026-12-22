package com.circleup.events.reminders;

import com.circleup.events.grpc.client.GroupServiceClient;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Service;

/**
 * Sends event reminders when they fall due (FR-EVT-05).
 *
 * <p>The Redis sorted set of {@link ReminderQueue} says which reminders are due; the database
 * decides. Each due reminder is claimed in its own transaction ({@link ReminderStore#claim}), so
 * running the job on several instances at once sends each reminder once. It goes to the members
 * who answered GOING or MAYBE and are still in the group, through Group Service.
 *
 * <ul>
 *   <li>If the notification cannot be sent, the claim is undone and the next run tries again.</li>
 *   <li>A reminder more than {@code max-lateness} late, or one before the start that only comes up
 *       once the event has started, is dropped rather than sent.</li>
 *   <li>If the instance stops between the claim and the send, that reminder is lost: reminders
 *       are sent at most once.</li>
 * </ul>
 */
@Service
@EnableConfigurationProperties(ReminderProperties.class)
public class ReminderDispatcher {

    public static final String NOTIFY_REMINDER = "EVENT_REMINDER";

    private static final UUID NIL = new UUID(0, 0);
    private static final Logger log = LoggerFactory.getLogger(ReminderDispatcher.class);

    /** What happened to one reminder of a run. */
    enum Outcome {
        /** Sent, or there was nobody to send it to. Off the schedule. */
        SENT,
        /** Not due, gone, or too late. Off the schedule or moved. */
        DROPPED,
        /** Left on the schedule for the next run. */
        RETRY
    }

    private final ReminderQueue queue;
    private final ReminderStore store;
    private final EventReminderRepository reminders;
    private final GroupServiceClient groupService;
    private final ReminderProperties properties;
    private final Clock clock;

    @Autowired
    public ReminderDispatcher(
            ReminderQueue queue,
            ReminderStore store,
            EventReminderRepository reminders,
            GroupServiceClient groupService,
            ReminderProperties properties
    ) {
        this(queue, store, reminders, groupService, properties, Clock.systemUTC());
    }

    public ReminderDispatcher(
            ReminderQueue queue,
            ReminderStore store,
            EventReminderRepository reminders,
            GroupServiceClient groupService,
            ReminderProperties properties,
            Clock clock
    ) {
        this.queue = queue;
        this.store = store;
        this.reminders = reminders;
        this.groupService = groupService;
        this.properties = properties;
        this.clock = clock;
    }

    /**
     * Handles every reminder on the schedule that is due now. One that fails is logged and left for
     * the next run; the others are still handled.
     *
     * @return how many reminders this run sent
     * @throws RuntimeException if Redis cannot be reached
     */
    public int sendDueReminders() {
        Instant now = now();
        int sent = 0;
        // Reminders left on the schedule stay at the head of what is due, so the next page skips them.
        long kept = 0;
        List<UUID> page;
        do {
            page = queue.due(now, kept, properties.batchSize());
            for (UUID reminderId : page) {
                switch (handle(reminderId, now)) {
                    case SENT -> sent++;
                    case RETRY -> kept++;
                    case DROPPED -> { }
                }
            }
        } while (page.size() == properties.batchSize());

        if (sent > 0) {
            log.info("Sent {} event reminder(s)", sent);
        }
        return sent;
    }

    /**
     * Puts every reminder not sent yet on the Redis schedule at its due time, to repair writes to
     * Redis that failed or were lost. Members of reminders that no longer exist are left; they are
     * dropped when they come due.
     *
     * @return how many reminders were scheduled
     * @throws RuntimeException if the database or Redis cannot be reached
     */
    public int resync() {
        int total = 0;
        Instant afterRemindAt = Instant.EPOCH;
        UUID afterId = NIL;
        List<EventReminderEntity> page;
        do {
            page = reminders.findUnsentAfter(afterRemindAt, afterId, properties.batchSize());
            queue.scheduleAll(page);
            total += page.size();
            if (!page.isEmpty()) {
                afterRemindAt = page.getLast().getRemindAt();
                afterId = page.getLast().getId();
            }
        } while (page.size() == properties.batchSize());
        log.debug("Reminder schedule resynced: {} reminder(s) pending", total);
        return total;
    }

    Outcome handle(UUID reminderId, Instant now) {
        DueReminder due;
        try {
            ReminderStore.Claim claim = store.claim(reminderId, now);
            if (!claim.claimed()) {
                if (claim.notBefore() != null) {
                    queue.schedule(reminderId, claim.notBefore());
                } else {
                    queue.unschedule(List.of(reminderId));
                }
                return Outcome.DROPPED;
            }
            due = claim.due();
        } catch (RuntimeException ex) {
            log.error("Could not claim reminder {}; trying again next run", reminderId, ex);
            return Outcome.RETRY;
        }

        if (isStale(due, now)) {
            log.info("Dropped reminder {} of event {}: due at {}, too late to send at {}",
                    reminderId, due.eventId(), due.remindAt(), now);
            queue.unschedule(List.of(reminderId));
            return Outcome.DROPPED;
        }
        try {
            int notified = deliver(due, now);
            log.debug("Reminder {} of event {} reached {} member(s)", reminderId, due.eventId(), notified);
        } catch (RuntimeException ex) {
            log.warn("Could not send reminder {} of event {}; trying again next run", reminderId, due.eventId(), ex);
            release(reminderId, now);
            return Outcome.RETRY;
        }
        queue.unschedule(List.of(reminderId));
        return Outcome.SENT;
    }

    private boolean isStale(DueReminder due, Instant now) {
        if (now.isAfter(due.remindAt().plus(properties.maxLateness()))) {
            return true;
        }
        // "1 hour before" is pointless once the event has begun. "When it starts" is not.
        return due.offsetMinutes() > 0 && !due.startsAt().isAfter(now);
    }

    /** @return how many members were notified */
    private int deliver(DueReminder due, Instant now) {
        if (due.attendeeIds().isEmpty()) {
            return 0;
        }
        // Someone who answered and then left the group hears no more of its events.
        Set<UUID> members = groupService.memberIds(due.groupId());
        List<UUID> recipients = due.attendeeIds().stream().filter(members::contains).toList();
        if (recipients.isEmpty()) {
            return 0;
        }
        Map<String, String> data = new LinkedHashMap<>();
        data.put("eventId", due.eventId().toString());
        data.put("groupId", due.groupId().toString());
        data.put("title", due.title());
        data.put("startsAt", due.startsAt().toString());
        data.put("reminderId", due.reminderId().toString());
        data.put("offsetMinutes", Integer.toString(due.offsetMinutes()));
        return groupService.notifyUsers(recipients, NOTIFY_REMINDER, ReminderMessages.TITLE,
                ReminderMessages.message(due.title(), due.startsAt(), now), data);
    }

    private void release(UUID reminderId, Instant claimedAt) {
        try {
            if (!store.release(reminderId, claimedAt)) {
                // Moved or deleted meanwhile; its own write took care of the schedule.
                log.debug("Reminder {} changed before its claim could be undone", reminderId);
            }
        } catch (RuntimeException ex) {
            log.error("Could not undo the claim on reminder {}; it will not be sent", reminderId, ex);
        }
    }

    /** PostgreSQL keeps microseconds, so the claim's time must be one it can store exactly. */
    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }
}
