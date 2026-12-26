package com.circleup.events.events;

import com.circleup.common.security.CurrentUser;
import com.circleup.events.exception.EventException;
import com.circleup.events.exception.EventException.Reason;
import com.circleup.events.grpc.client.ConversationClient;
import com.circleup.events.grpc.client.GroupServiceClient;
import com.circleup.events.grpc.client.GroupServiceException;
import com.circleup.events.reminders.EventReminderEntity;
import com.circleup.events.reminders.EventReminderRepository;
import com.circleup.events.reminders.EventRemindersResponse;
import com.circleup.events.reminders.ReminderDto;
import com.circleup.events.reminders.ReminderQueue;
import com.circleup.events.rules.EffectiveEventRules;
import com.circleup.events.rules.EventRuleService;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;

/**
 * Group events: create, read, edit, cancel and delete (FR-EVT-01 to FR-EVT-03), RSVPs (FR-EVT-04),
 * reminders (FR-EVT-05) and RSVP counts (FR-EVT-07).
 *
 * <ul>
 *   <li>Every member of a group sees its events and may answer them.</li>
 *   <li>Only the organiser or a group owner or admin may edit, cancel or delete an event, or
 *       add or remove its reminders.</li>
 *   <li>The group may also be a direct chat, whose two people are its members.</li>
 *   <li>To someone outside the group an event does not exist: they get 404, not 403.</li>
 *   <li>Members are told of new, changed and cancelled events through Group Service. That is
 *       best effort, after the change is committed: a failed notification does not undo it.</li>
 *   <li>Every change to reminders is followed by one to their Redis schedule ({@link ReminderQueue}),
 *       also after the commit and best effort: the reminder job repairs the schedule.</li>
 * </ul>
 */
@Service
public class EventService {

    public static final String NOTIFY_CREATED = "EVENT_CREATED";
    public static final String NOTIFY_UPDATED = "EVENT_UPDATED";
    public static final String NOTIFY_CANCELLED = "EVENT_CANCELLED";

    public static final int MAX_PAGE_SIZE = 100;

    static final String MSG_EVENTS_DISABLED = "Events are turned off";
    static final String MSG_NOT_MEMBER = "You are not a member of this group";
    static final String MSG_NOT_MANAGER = "Only the organiser or a group admin can change this event";
    static final String MSG_GROUP_UNAVAILABLE = "Could not reach Group Service. Try again";
    static final String MSG_STARTS_IN_PAST = "startsAt must be in the future";
    static final String MSG_ENDS_BEFORE_START = "endsAt must be after startsAt";
    static final String MSG_READ_ONLY = "You cannot add or change events in this conversation";
    static final String MSG_REMINDERS_DISABLED = "Reminders are turned off";

    private static final Set<String> MANAGER_ROLES = Set.of("OWNER", "ADMIN");
    private static final Logger log = LoggerFactory.getLogger(EventService.class);

    private final EventRepository eventRepository;
    private final EventRsvpRepository rsvpRepository;
    private final EventReminderRepository reminderRepository;
    private final ReminderQueue reminderQueue;
    private final EventStore store;
    private final EventRuleService ruleService;
    private final GroupServiceClient groupService;
    private final Clock clock;
    private EventChatCards chatCards = EventChatCards.NONE;

    @Autowired
    public EventService(
            EventRepository eventRepository,
            EventRsvpRepository rsvpRepository,
            EventReminderRepository reminderRepository,
            ReminderQueue reminderQueue,
            EventStore store,
            EventRuleService ruleService,
            GroupServiceClient groupService
    ) {
        this(eventRepository, rsvpRepository, reminderRepository, reminderQueue, store, ruleService, groupService,
                Clock.systemUTC());
    }

    public EventService(
            EventRepository eventRepository,
            EventRsvpRepository rsvpRepository,
            EventReminderRepository reminderRepository,
            ReminderQueue reminderQueue,
            EventStore store,
            EventRuleService ruleService,
            GroupServiceClient groupService,
            Clock clock
    ) {
        this.eventRepository = eventRepository;
        this.rsvpRepository = rsvpRepository;
        this.reminderRepository = reminderRepository;
        this.reminderQueue = reminderQueue;
        this.store = store;
        this.ruleService = ruleService;
        this.groupService = groupService;
        this.clock = clock;
    }

    /** Shows new events in the chat; none until set. */
    @Autowired(required = false)
    public void setChatCards(EventChatCards chatCards) {
        this.chatCards = chatCards;
    }

    /**
     * Creates an event in a group, with the organiser going, and tells the other members (FR-EVT-01).
     *
     * <ol>
     *   <li>R-EVT-1 of the organiser's org and region must allow events.</li>
     *   <li>The organiser must be a member of the group.</li>
     *   <li>The group may have at most R-EVT-2 scheduled events that have not started.</li>
     * </ol>
     *
     * @throws IllegalArgumentException if the times are not valid
     * @throws EventException FORBIDDEN, CONFLICT or UNAVAILABLE, with a message for the user
     */
    public EventDto createEvent(CurrentUser user, UUID groupId, EventRequest request) {
        Instant now = now();
        EffectiveEventRules rules = ruleService.getEffectiveRules(user.orgId(), user.region());
        if (!rules.eventsEnabled()) {
            throw new EventException(Reason.FORBIDDEN, MSG_EVENTS_DISABLED);
        }
        EventDetails details = toDetails(request, now);
        requireCanWrite(memberRole(groupId, user.userId())
                .orElseThrow(() -> new EventException(Reason.FORBIDDEN, MSG_NOT_MEMBER)));

        EventEntity event = store.create(groupId, details, user.userId(), rules.maxUpcomingEventsPerGroup(), now);
        log.info("Event {} created in group {} by {} for {}", event.getId(), groupId, user.userId(),
                event.getStartsAt());
        notifyMembers(event, NOTIFY_CREATED, "New event", "New event: " + event.getTitle(), user.userId());
        chatCards.created(event, user);
        return toDto(event, user.userId());
    }

    /**
     * @throws EventException NOT_FOUND if there is no such event or the user is not in its group
     */
    public EventDto getEvent(UUID eventId, UUID userId) {
        EventEntity event = loadForMember(eventId, userId).event();
        return toDto(event, userId);
    }

    /**
     * Lists a group's events: those that have not ended, soonest first, or those that have, latest
     * first. Cancelled events are listed too, so members see that they were called off.
     *
     * @param when {@code upcoming} or {@code past}
     * @throws IllegalArgumentException if {@code when}, {@code page} or {@code size} is not valid
     * @throws EventException FORBIDDEN if the user is not a member, UNAVAILABLE if that cannot be checked
     */
    public EventListResponse listGroupEvents(UUID groupId, UUID userId, String when, int page, int size) {
        boolean upcoming = parseWhen(when);
        PageRequest pageRequest = pageRequest(page, size);
        if (memberRole(groupId, userId).isEmpty()) {
            throw new EventException(Reason.FORBIDDEN, MSG_NOT_MEMBER);
        }
        Instant now = now();
        Page<EventEntity> events = upcoming
                ? eventRepository.findUpcoming(groupId, now, pageRequest)
                : eventRepository.findPast(groupId, now, pageRequest);
        return toListResponse(events, userId);
    }

    /**
     * The scheduled events, in any group, that the user is going to or might go to and that have
     * not ended, soonest first.
     */
    public EventListResponse listMyUpcomingEvents(UUID userId, int page, int size) {
        Page<EventEntity> events = eventRepository.findUpcomingAttendedBy(userId, now(), pageRequest(page, size));
        return toListResponse(events, userId);
    }

    /**
     * Replaces the details of an event that has not started, and tells the other members (FR-EVT-02).
     * Its reminders move with its start time.
     *
     * @throws IllegalArgumentException if the times are not valid
     * @throws EventException NOT_FOUND, FORBIDDEN, CONFLICT or UNAVAILABLE
     */
    public EventDto updateEvent(UUID eventId, UUID userId, EventRequest request) {
        Instant now = now();
        EventDetails details = toDetails(request, now);
        Membership membership = loadForMember(eventId, userId);
        requireManager(membership, userId);
        requireCanWrite(membership.role());

        EventEntity event = store.update(eventId, details, now);
        log.info("Event {} updated by {}", eventId, userId);
        rescheduleReminders(eventId);
        notifyMembers(event, NOTIFY_UPDATED, "Event updated", event.getTitle() + " was updated", userId);
        chatCards.changed(event.getGroupId());
        return toDto(event, userId);
    }

    /**
     * Cancels an event that has not ended and tells the other members (FR-EVT-03). It stays listed,
     * as cancelled; its pending reminders are dropped.
     *
     * @throws EventException NOT_FOUND, FORBIDDEN, CONFLICT or UNAVAILABLE
     */
    public EventDto cancelEvent(UUID eventId, UUID userId) {
        requireManager(loadForMember(eventId, userId), userId);

        // Read first: the cancel deletes the pending ones. A reminder added in between is dropped
        // from the schedule when it comes due.
        List<UUID> reminderIds = reminderRepository.findIdsByEventId(eventId);
        EventEntity event = store.cancel(eventId, now());
        log.info("Event {} cancelled by {}", eventId, userId);
        reminderQueue.unschedule(reminderIds);
        notifyCancelled(event, userId);
        chatCards.changed(event.getGroupId());
        return toDto(event, userId);
    }

    /**
     * Deletes an event with its answers and reminders. If it had not ended and was not cancelled,
     * the other members are told it is cancelled.
     *
     * @throws EventException NOT_FOUND, FORBIDDEN or UNAVAILABLE
     */
    public void deleteEvent(UUID eventId, UUID userId) {
        requireManager(loadForMember(eventId, userId), userId);

        Instant now = now();
        List<UUID> reminderIds = reminderRepository.findIdsByEventId(eventId);
        EventEntity event = store.delete(eventId);
        log.info("Event {} deleted by {}", eventId, userId);
        reminderQueue.unschedule(reminderIds);
        if (event.isScheduledAndNotOver(now)) {
            notifyCancelled(event, userId);
        }
        chatCards.changed(event.getGroupId());
    }

    /**
     * Cancels every event of a deleted group that has not ended and drops its pending reminders
     * (CancelGroupEvents). Group Service tells the members that the group is gone, so no event
     * notifications are sent. Answers are kept.
     *
     * @return how many events were cancelled; 0 on a repeat
     */
    public int cancelGroupEvents(UUID groupId) {
        EventStore.GroupCancellation cancelled = store.cancelGroupEvents(groupId, now());
        if (!cancelled.eventIds().isEmpty()) {
            log.info("Cancelled {} events of deleted group {}", cancelled.eventIds().size(), groupId);
        }
        reminderQueue.unschedule(cancelled.reminderIds());
        return cancelled.eventIds().size();
    }

    /**
     * Records the member's answer, replacing any earlier one (FR-EVT-04). Answers close when the
     * event starts.
     *
     * @return the event with its new counts
     * @throws EventException NOT_FOUND, CONFLICT or UNAVAILABLE
     */
    public EventDto answer(UUID eventId, UUID userId, RsvpResponse response) {
        EventEntity event = loadForMember(eventId, userId).event();
        store.answer(eventId, userId, response, now());
        chatCards.changed(event.getGroupId());
        return getStored(eventId, userId);
    }

    /**
     * Takes back the member's answer. Nothing happens if they had not answered.
     *
     * @throws EventException NOT_FOUND, CONFLICT or UNAVAILABLE
     */
    public void withdrawAnswer(UUID eventId, UUID userId) {
        EventEntity event = loadForMember(eventId, userId).event();
        store.withdrawAnswer(eventId, userId, now());
        chatCards.changed(event.getGroupId());
    }

    /**
     * Who answered the event and how, with the counts (FR-EVT-07).
     *
     * @throws EventException NOT_FOUND or UNAVAILABLE
     */
    public EventRsvpsResponse listAnswers(UUID eventId, UUID userId) {
        loadForMember(eventId, userId);
        List<EventRsvpsResponse.Rsvp> items = rsvpRepository.findByEventIdOrderByRespondedAtAscUserIdAsc(eventId)
                .stream()
                .map(EventRsvpsResponse.Rsvp::from)
                .toList();
        RsvpCounts counts = RsvpCounts.NONE;
        for (EventRsvpsResponse.Rsvp item : items) {
            counts = counts.plus(item.response(), 1);
        }
        return new EventRsvpsResponse(eventId, counts, items);
    }

    // --- FR-EVT-05: reminders ---

    /**
     * The event's reminders, the earliest first. Any member may see them.
     *
     * @throws EventException NOT_FOUND or UNAVAILABLE
     */
    public EventRemindersResponse listReminders(UUID eventId, UUID userId) {
        loadForMember(eventId, userId);
        return new EventRemindersResponse(eventId, reminderRepository.findByEventIdOrderByRemindAtAscIdAsc(eventId)
                .stream()
                .map(ReminderDto::from)
                .toList());
    }

    /**
     * Adds a reminder {@code offsetMinutes} before the event starts, for the members going or maybe
     * going. The event may have at most R-EVT-3 reminders, as the rules of the user adding it say;
     * 0 turns reminders off for them.
     *
     * @throws IllegalArgumentException if that time has already passed
     * @throws EventException FORBIDDEN, NOT_FOUND, CONFLICT or UNAVAILABLE
     */
    public ReminderDto addReminder(CurrentUser user, UUID eventId, int offsetMinutes) {
        EffectiveEventRules rules = ruleService.getEffectiveRules(user.orgId(), user.region());
        if (rules.maxRemindersPerEvent() <= 0) {
            throw new EventException(Reason.FORBIDDEN, MSG_REMINDERS_DISABLED);
        }
        requireManager(loadForMember(eventId, user.userId()), user.userId());

        EventReminderEntity reminder = store.addReminder(eventId, offsetMinutes, rules.maxRemindersPerEvent(), now());
        log.info("Reminder {} added to event {} by {}, {} minutes before", reminder.getId(), eventId,
                user.userId(), offsetMinutes);
        reminderQueue.schedule(reminder.getId(), reminder.getRemindAt());
        return ReminderDto.from(reminder);
    }

    /**
     * @throws EventException NOT_FOUND, FORBIDDEN, CONFLICT or UNAVAILABLE
     */
    public void deleteReminder(UUID eventId, UUID reminderId, UUID userId) {
        requireManager(loadForMember(eventId, userId), userId);

        store.deleteReminder(eventId, reminderId, now());
        log.info("Reminder {} of event {} deleted by {}", reminderId, eventId, userId);
        reminderQueue.unschedule(List.of(reminderId));
    }

    /** Puts the event's pending reminders on the schedule at their new times, and takes sent ones off. */
    private void rescheduleReminders(UUID eventId) {
        List<UUID> sent = new ArrayList<>();
        for (EventReminderEntity reminder : reminderRepository.findByEventIdOrderByRemindAtAscIdAsc(eventId)) {
            if (reminder.isSent()) {
                sent.add(reminder.getId());
            } else {
                reminderQueue.schedule(reminder.getId(), reminder.getRemindAt());
            }
        }
        reminderQueue.unschedule(sent);
    }

    // --- Checks ---

    /** The event and the user's role in its group. */
    private record Membership(EventEntity event, String role) {
    }

    private Membership loadForMember(UUID eventId, UUID userId) {
        EventEntity event = eventRepository.findById(eventId)
                .orElseThrow(() -> new EventException(Reason.NOT_FOUND, EventStore.MSG_NOT_FOUND));
        String role = memberRole(event.getGroupId(), userId)
                .orElseThrow(() -> new EventException(Reason.NOT_FOUND, EventStore.MSG_NOT_FOUND));
        return new Membership(event, role);
    }

    /**
     * The event, if the user may manage it: they are its organiser or an owner or admin of its group.
     * For the other event operations of this package.
     *
     * @throws EventException NOT_FOUND, FORBIDDEN or UNAVAILABLE
     */
    EventEntity requireManagedEvent(UUID eventId, UUID userId) {
        Membership membership = loadForMember(eventId, userId);
        requireManager(membership, userId);
        return membership.event();
    }

    private static void requireManager(Membership membership, UUID userId) {
        if (!membership.event().getCreatedBy().equals(userId) && !MANAGER_ROLES.contains(membership.role())) {
            throw new EventException(Reason.FORBIDDEN, MSG_NOT_MANAGER);
        }
    }

    /** One of the two people of a direct chat may have blocked the other. */
    private static void requireCanWrite(String role) {
        if (ConversationClient.ROLE_DIRECT_READ_ONLY.equals(role)) {
            throw new EventException(Reason.FORBIDDEN, MSG_READ_ONLY);
        }
    }

    private Optional<String> memberRole(UUID groupId, UUID userId) {
        try {
            return groupService.memberRole(groupId, userId);
        } catch (GroupServiceException ex) {
            log.warn("Could not check membership of {} in group {}", userId, groupId, ex);
            throw new EventException(Reason.UNAVAILABLE, MSG_GROUP_UNAVAILABLE, ex);
        }
    }

    /** Trims the text, turns blank optional text into null, and checks the times. */
    static EventDetails toDetails(EventRequest request, Instant now) {
        String title = request.title() == null ? "" : request.title().trim();
        if (title.isEmpty()) {
            throw new IllegalArgumentException("title is required");
        }
        if (request.startsAt() == null) {
            throw new IllegalArgumentException("startsAt is required");
        }
        Instant startsAt = request.startsAt().truncatedTo(ChronoUnit.MICROS);
        Instant endsAt = request.endsAt() == null ? null : request.endsAt().truncatedTo(ChronoUnit.MICROS);
        if (!startsAt.isAfter(now)) {
            throw new IllegalArgumentException(MSG_STARTS_IN_PAST);
        }
        if (endsAt != null && !endsAt.isAfter(startsAt)) {
            throw new IllegalArgumentException(MSG_ENDS_BEFORE_START);
        }
        if ((request.latitude() == null) != (request.longitude() == null)) {
            throw new IllegalArgumentException("latitude and longitude go together");
        }
        return new EventDetails(title, blankToNull(request.description()), blankToNull(request.location()),
                startsAt, endsAt, request.latitude(), request.longitude());
    }

    private static String blankToNull(String text) {
        return (text == null || text.isBlank()) ? null : text.trim();
    }

    /** @return true for {@code upcoming}, false for {@code past} */
    private static boolean parseWhen(String when) {
        return switch (when == null ? "" : when.trim().toLowerCase(Locale.ROOT)) {
            case "upcoming" -> true;
            case "past" -> false;
            default -> throw new IllegalArgumentException("when must be upcoming or past");
        };
    }

    private static PageRequest pageRequest(int page, int size) {
        if (page < 0) {
            throw new IllegalArgumentException("page must be 0 or more");
        }
        if (size < 1 || size > MAX_PAGE_SIZE) {
            throw new IllegalArgumentException("size must be between 1 and " + MAX_PAGE_SIZE);
        }
        return PageRequest.of(page, size);
    }

    // --- Views ---

    private EventDto getStored(UUID eventId, UUID userId) {
        EventEntity event = eventRepository.findById(eventId)
                .orElseThrow(() -> new EventException(Reason.NOT_FOUND, EventStore.MSG_NOT_FOUND));
        return toDto(event, userId);
    }

    private EventDto toDto(EventEntity event, UUID viewer) {
        return toDtos(List.of(event), viewer).getFirst();
    }

    private EventListResponse toListResponse(Page<EventEntity> events, UUID viewer) {
        return new EventListResponse(toDtos(events.getContent(), viewer), events.getNumber(), events.getSize(),
                events.getTotalElements());
    }

    /** Two queries for any number of events: the counts, and the viewer's own answers. */
    private List<EventDto> toDtos(List<EventEntity> events, UUID viewer) {
        if (events.isEmpty()) {
            return List.of();
        }
        List<UUID> ids = events.stream().map(EventEntity::getId).toList();
        Map<UUID, RsvpCounts> counts = new HashMap<>();
        for (EventRsvpRepository.RsvpCountRow row : rsvpRepository.countByResponse(ids)) {
            counts.merge(row.getEventId(), RsvpCounts.NONE.plus(row.getResponse(), row.getTotal()),
                    (a, b) -> new RsvpCounts(a.going() + b.going(), a.maybe() + b.maybe(),
                            a.notGoing() + b.notGoing()));
        }
        Map<UUID, RsvpResponse> mine = rsvpRepository.findByUserIdAndEventIdIn(viewer, ids).stream()
                .collect(Collectors.toMap(EventRsvpEntity::getEventId, EventRsvpEntity::getResponse));
        return events.stream()
                .map(event -> EventDto.from(event, counts.getOrDefault(event.getId(), RsvpCounts.NONE),
                        mine.get(event.getId())))
                .toList();
    }

    // --- Notifications ---

    private void notifyCancelled(EventEntity event, UUID actor) {
        notifyMembers(event, NOTIFY_CANCELLED, "Event cancelled", event.getTitle() + " was cancelled", actor);
    }

    private void notifyMembers(EventEntity event, String type, String title, String message, UUID actor) {
        Map<String, String> data = new LinkedHashMap<>();
        data.put("eventId", event.getId().toString());
        data.put("groupId", event.getGroupId().toString());
        data.put("title", event.getTitle());
        data.put("startsAt", event.getStartsAt().toString());
        try {
            int notified = groupService.notifyGroup(event.getGroupId(), type, title, message, List.of(actor), data);
            log.debug("{} for event {} reached {} members", type, event.getId(), notified);
        } catch (GroupServiceException ex) {
            log.warn("Could not send {} for event {} to group {}", type, event.getId(), event.getGroupId(), ex);
        }
    }

    /**
     * PostgreSQL keeps microseconds and rounds the rest, so a finer time would come back different
     * from what was returned.
     */
    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }
}
