package com.circleup.events.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.circleup.common.security.CurrentUser;
import com.circleup.events.events.EventDto;
import com.circleup.events.events.EventRequest;
import com.circleup.events.events.EventService;
import com.circleup.events.events.RsvpResponse;
import com.circleup.events.exception.EventException;
import com.circleup.events.exception.EventException.Reason;
import com.circleup.events.grpc.client.CallServiceClient;
import com.circleup.events.grpc.client.GroupServiceClient;
import com.circleup.events.reminders.EventReminderRepository;
import com.circleup.events.reminders.ReminderDispatcher;
import com.circleup.events.reminders.ReminderDto;
import com.circleup.events.reminders.ReminderProperties;
import com.circleup.events.reminders.ReminderQueue;
import com.circleup.events.reminders.ReminderStore;
import com.circleup.events.rules.EventRuleService;
import com.circleup.events.rules.UpdateEventRulesRequest;
import com.circleup.proto.call.v1.CallServiceGrpc;
import com.circleup.proto.group.GetMemberIdsRequest;
import com.circleup.proto.group.GetMemberIdsResponse;
import com.circleup.proto.group.GroupServiceGrpc;
import com.circleup.proto.group.IsMemberRequest;
import com.circleup.proto.group.IsMemberResponse;
import com.circleup.proto.group.NotifyGroupRequest;
import com.circleup.proto.group.NotifyResponse;
import com.circleup.proto.group.NotifyUsersRequest;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import io.grpc.stub.StreamObserver;
import java.io.IOException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * Reminders (FR-EVT-05, R-EVT-3) and the job that sends them, against real PostgreSQL and Redis.
 * The job's scheduler is off; each test runs the dispatcher at the moment it chooses. Group Service
 * is an in-process gRPC fake, reached through the real {@link GroupServiceClient}.
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {
                "circleup.events.group-service.enabled=false",
                "circleup.events.call-service.enabled=false",
                "circleup.events.reminders.enabled=false",
                "circleup.grpc.enabled=false"
        })
@Testcontainers(disabledWithoutDocker = true)
class EventRemindersIntegrationTest {

    private static final String SERVER_NAME = "events-it-reminders-groups";
    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID ORGANISER = UUID.randomUUID();
    private static final UUID MAYBE = UUID.randomUUID();
    private static final UUID NOT_GOING = UUID.randomUUID();
    private static final UUID SILENT = UUID.randomUUID();

    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:16-alpine");

    @Container
    static final GenericContainer<?> REDIS = new GenericContainer<>("redis:7-alpine").withExposedPorts(6379);

    static final FakeGroupService GROUPS = new FakeGroupService();
    static final Server GROUP_SERVER = startGroupServer();

    @DynamicPropertySource
    static void containerProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
    }

    @TestConfiguration
    static class FakeGroupServiceConfig {
        @Bean
        GroupServiceClient groupServiceClient() {
            return new GroupServiceClient(
                    GroupServiceGrpc.newBlockingStub(InProcessChannelBuilder.forName(SERVER_NAME).build()),
                    Duration.ofSeconds(2));
        }

        /** Not used here: calling a group is covered by EventsIntegrationTest. */
        @Bean
        CallServiceClient callServiceClient() {
            return new CallServiceClient(
                    CallServiceGrpc.newBlockingStub(InProcessChannelBuilder.forName(SERVER_NAME + "-calls").build()),
                    Duration.ofSeconds(2));
        }
    }

    @Autowired
    private EventService eventService;
    @Autowired
    private EventRuleService ruleService;
    @Autowired
    private EventReminderRepository reminderRepository;
    @Autowired
    private ReminderQueue queue;
    @Autowired
    private ReminderStore store;
    @Autowired
    private ReminderProperties properties;
    @Autowired
    private GroupServiceClient groupServiceClient;
    @Autowired
    private JdbcTemplate jdbc;
    @Autowired
    private StringRedisTemplate redis;

    @AfterAll
    static void stopGroupServer() {
        GROUP_SERVER.shutdownNow();
    }

    @BeforeEach
    void reset() {
        jdbc.update("DELETE FROM events");
        jdbc.update("DELETE FROM rules WHERE scope <> 'GLOBAL'");
        jdbc.update("UPDATE rules SET events_enabled = TRUE, max_upcoming_events_per_group = 20, "
                + "max_reminders_per_event = 3, updated_by = NULL");
        redis.execute((RedisCallback<Void>) connection -> {
            connection.serverCommands().flushDb();
            return null;
        });
        GROUPS.reset();
        for (UUID member : List.of(ORGANISER, MAYBE, NOT_GOING, SILENT)) {
            GROUPS.join(GROUP, member, "MEMBER");
        }
    }

    // --- The job ---

    @Test
    void aReminderIsScheduledInRedisAndSentWhenDueToThoseGoingOrMaybeGoing() {
        EventDto event = createEvent("Meetup", inDays(2));
        eventService.answer(event.eventId(), MAYBE, RsvpResponse.MAYBE);
        eventService.answer(event.eventId(), NOT_GOING, RsvpResponse.NOT_GOING);

        ReminderDto reminder = eventService.addReminder(organiser(), event.eventId(), 60);

        Instant remindAt = event.startsAt().minus(60, ChronoUnit.MINUTES);
        assertThat(reminder.remindAt()).isEqualTo(remindAt);
        assertThat(score(reminder.reminderId())).isEqualTo((double) remindAt.toEpochMilli());

        assertThat(dispatcherAt(remindAt.minusSeconds(1)).sendDueReminders()).as("not due yet").isZero();
        assertThat(GROUPS.reminders).isEmpty();

        assertThat(dispatcherAt(remindAt.plusSeconds(5)).sendDueReminders()).isEqualTo(1);

        assertThat(GROUPS.reminders).singleElement().satisfies(note -> {
            assertThat(note.getUserIdsList()).containsExactlyInAnyOrder(ORGANISER.toString(), MAYBE.toString());
            assertThat(note.getNotificationType()).isEqualTo(ReminderDispatcher.NOTIFY_REMINDER);
            assertThat(note.getTitle()).isEqualTo("Event reminder");
            assertThat(note.getMessage()).isEqualTo("Meetup starts in 1 hour");
            assertThat(note.getDataMap()).containsEntry("eventId", event.eventId().toString())
                    .containsEntry("startsAt", event.startsAt().toString())
                    .containsEntry("offsetMinutes", "60");
        });
        assertThat(sentAt(reminder.reminderId())).isEqualTo(remindAt.plusSeconds(5));
        assertThat(queue.size()).isZero();
        assertThat(eventService.listReminders(event.eventId(), MAYBE).items()).singleElement()
                .satisfies(item -> assertThat(item.sentAt()).isEqualTo(remindAt.plusSeconds(5)));

        assertThat(dispatcherAt(remindAt.plusSeconds(40)).sendDueReminders()).as("sent once").isZero();
        assertThat(GROUPS.reminders).hasSize(1);
    }

    @Test
    void severalInstancesRunningAtOnceSendEachReminderOnce() throws Exception {
        EventDto event = createEvent("Race", inDays(1));
        List<ReminderDto> added = List.of(
                eventService.addReminder(organiser(), event.eventId(), 30),
                eventService.addReminder(organiser(), event.eventId(), 40),
                eventService.addReminder(organiser(), event.eventId(), 50));
        Instant now = event.startsAt().minus(29, ChronoUnit.MINUTES);

        int instances = 6;
        ExecutorService pool = Executors.newFixedThreadPool(instances);
        CountDownLatch go = new CountDownLatch(1);
        List<Future<Integer>> results = new ArrayList<>();
        try {
            for (int i = 0; i < instances; i++) {
                results.add(pool.submit(() -> {
                    go.await();
                    return dispatcherAt(now).sendDueReminders();
                }));
            }
            go.countDown();
            int sent = 0;
            for (Future<Integer> result : results) {
                sent += result.get();
            }
            assertThat(sent).isEqualTo(3);
        } finally {
            pool.shutdownNow();
        }
        assertThat(GROUPS.reminders).hasSize(3);
        assertThat(GROUPS.reminders).extracting(note -> note.getDataMap().get("reminderId"))
                .containsExactlyInAnyOrderElementsOf(added.stream().map(r -> r.reminderId().toString()).toList());
    }

    @Test
    void aFailedSendIsTriedAgainOnTheNextRun() {
        EventDto event = createEvent("Retry", inDays(1));
        ReminderDto reminder = eventService.addReminder(organiser(), event.eventId(), 120);
        Instant due = reminder.remindAt().plusSeconds(1);
        GROUPS.failNotify.set(true);

        assertThat(dispatcherAt(due).sendDueReminders()).isZero();

        assertThat(sentAt(reminder.reminderId())).isNull();
        assertThat(score(reminder.reminderId())).isNotNull();

        GROUPS.failNotify.set(false);
        assertThat(dispatcherAt(due.plusSeconds(20)).sendDueReminders()).isEqualTo(1);
        assertThat(GROUPS.reminders).singleElement()
                .satisfies(note -> assertThat(note.getMessage()).isEqualTo("Retry starts in 2 hours"));
    }

    @Test
    void someoneWhoLeftTheGroupGetsNoReminder() {
        EventDto event = createEvent("Farewell", inDays(1));
        eventService.answer(event.eventId(), MAYBE, RsvpResponse.GOING);
        ReminderDto reminder = eventService.addReminder(organiser(), event.eventId(), 15);
        GROUPS.leave(GROUP, MAYBE);

        dispatcherAt(reminder.remindAt()).sendDueReminders();

        assertThat(GROUPS.reminders).singleElement()
                .satisfies(note -> assertThat(note.getUserIdsList()).containsExactly(ORGANISER.toString()));
    }

    @Test
    void aReminderMissedByMoreThanTheMaxLatenessIsDropped() {
        EventDto event = createEvent("Outage", inDays(3));
        ReminderDto reminder = eventService.addReminder(organiser(), event.eventId(), 2880);

        int sent = dispatcherAt(reminder.remindAt().plus(properties.maxLateness()).plusSeconds(1)).sendDueReminders();

        assertThat(sent).isZero();
        assertThat(GROUPS.reminders).isEmpty();
        assertThat(sentAt(reminder.reminderId())).as("handled, so not tried again").isNotNull();
        assertThat(queue.size()).isZero();
    }

    // --- Keeping Redis in step ---

    @Test
    void movingAnEventMovesItsRemindersOnTheScheduleAndCancellingTakesThemOff() {
        EventDto event = createEvent("Moving", inDays(2));
        ReminderDto reminder = eventService.addReminder(organiser(), event.eventId(), 60);

        Instant newStart = inDays(4);
        eventService.updateEvent(event.eventId(), ORGANISER, new EventRequest("Moving", null, null, newStart, null));

        assertThat(score(reminder.reminderId()))
                .isEqualTo((double) newStart.minus(60, ChronoUnit.MINUTES).toEpochMilli());

        eventService.cancelEvent(event.eventId(), ORGANISER);

        assertThat(queue.size()).isZero();
        assertThat(reminderRepository.findIdsByEventId(event.eventId())).isEmpty();
    }

    @Test
    void deletingAReminderOrItsEventTakesItOffTheSchedule() {
        EventDto event = createEvent("Short-lived", inDays(2));
        ReminderDto first = eventService.addReminder(organiser(), event.eventId(), 60);
        eventService.addReminder(organiser(), event.eventId(), 120);

        eventService.deleteReminder(event.eventId(), first.reminderId(), ORGANISER);
        assertThat(score(first.reminderId())).isNull();
        assertThat(queue.size()).isEqualTo(1);
        assertThat(reason(() -> eventService.deleteReminder(event.eventId(), first.reminderId(), ORGANISER)))
                .isEqualTo(Reason.NOT_FOUND);

        eventService.deleteEvent(event.eventId(), ORGANISER);
        assertThat(queue.size()).isZero();
    }

    @Test
    void resyncRebuildsALostScheduleFromTheDatabase() {
        EventDto event = createEvent("Rebuilt", inDays(2));
        ReminderDto reminder = eventService.addReminder(organiser(), event.eventId(), 45);
        insertSentReminder(event.eventId(), 1440, event.startsAt().minus(1, ChronoUnit.DAYS));
        redis.delete(ReminderQueue.KEY);

        assertThat(dispatcherAt(Instant.now()).resync()).isEqualTo(1);

        assertThat(queue.size()).isEqualTo(1);
        assertThat(score(reminder.reminderId())).isEqualTo((double) reminder.remindAt().toEpochMilli());
        assertThat(dispatcherAt(reminder.remindAt()).sendDueReminders()).isEqualTo(1);
    }

    @Test
    void scheduleEntriesWithNoReminderBehindThemAreDroppedAndMovedOnesAreFixed() {
        UUID ghost = UUID.randomUUID();
        Instant now = Instant.now().truncatedTo(ChronoUnit.MICROS);
        redis.opsForZSet().add(ReminderQueue.KEY, ghost.toString(), now.minusSeconds(60).toEpochMilli());
        redis.opsForZSet().add(ReminderQueue.KEY, "not-a-uuid", now.minusSeconds(60).toEpochMilli());
        EventDto event = createEvent("Stale score", inDays(1));
        ReminderDto reminder = eventService.addReminder(organiser(), event.eventId(), 10);
        // A write to Redis that was lost: the schedule says due now, the database says later.
        redis.opsForZSet().add(ReminderQueue.KEY, reminder.reminderId().toString(), now.minusSeconds(30).toEpochMilli());

        assertThat(dispatcherAt(now).sendDueReminders()).isZero();

        assertThat(score(ghost)).isNull();
        assertThat(redis.opsForZSet().score(ReminderQueue.KEY, "not-a-uuid")).isNull();
        assertThat(score(reminder.reminderId())).isEqualTo((double) reminder.remindAt().toEpochMilli());
        assertThat(GROUPS.reminders).isEmpty();
    }

    // --- R-EVT-3 and other checks ---

    @Test
    void anEventHasAtMostTheAllowedRemindersEachAtADifferentTime() {
        ruleService.updateRules(UUID.randomUUID(), "ORG", "org-1", new UpdateEventRulesRequest(null, null, 2));
        EventDto event = createEvent("Limited", inDays(3));
        eventService.addReminder(organiser(), event.eventId(), 60);

        EventException duplicate = catchThrowableOfType(EventException.class,
                () -> eventService.addReminder(organiser(), event.eventId(), 60));
        assertThat(duplicate.getReason()).isEqualTo(Reason.CONFLICT);
        assertThat(duplicate.getMessage()).isEqualTo("This event already has a reminder at that time");

        eventService.addReminder(organiser(), event.eventId(), 1440);
        EventException third = catchThrowableOfType(EventException.class,
                () -> eventService.addReminder(organiser(), event.eventId(), 0));
        assertThat(third.getReason()).isEqualTo(Reason.CONFLICT);
        assertThat(third.getMessage()).isEqualTo("This event already has 2 reminders, the most allowed");
        assertThat(eventService.listReminders(event.eventId(), SILENT).items()).extracting(ReminderDto::offsetMinutes)
                .containsExactly(1440, 60);
    }

    @Test
    void simultaneousAdditionsCannotPassTheLimit() throws Exception {
        EventDto event = createEvent("Busy", inDays(10));
        int attempts = 8;
        ExecutorService pool = Executors.newFixedThreadPool(attempts);
        CountDownLatch go = new CountDownLatch(1);
        List<Future<Boolean>> results = new ArrayList<>();
        try {
            for (int i = 0; i < attempts; i++) {
                int offset = 10 * (i + 1);
                results.add(pool.submit(() -> {
                    go.await();
                    try {
                        eventService.addReminder(organiser(), event.eventId(), offset);
                        return true;
                    } catch (EventException ex) {
                        assertThat(ex.getReason()).isEqualTo(Reason.CONFLICT);
                        return false;
                    }
                }));
            }
            go.countDown();
            long added = 0;
            for (Future<Boolean> result : results) {
                added += result.get() ? 1 : 0;
            }
            assertThat(added).isEqualTo(3);
        } finally {
            pool.shutdownNow();
        }
        assertThat(reminderRepository.countByEventId(event.eventId())).isEqualTo(3);
        assertThat(queue.size()).isEqualTo(3);
    }

    @Test
    void anOrgCanTurnRemindersOff() {
        ruleService.updateRules(UUID.randomUUID(), "ORG", "org-1", new UpdateEventRulesRequest(null, null, 0));
        EventDto event = createEvent("Quiet", inDays(1));

        EventException ex = catchThrowableOfType(EventException.class,
                () -> eventService.addReminder(organiser(), event.eventId(), 60));

        assertThat(ex.getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(ex.getMessage()).isEqualTo("Reminders are turned off");
    }

    @Test
    void aReminderMustStillBeAhead() {
        EventDto event = createEvent("Soon", Instant.now().plus(30, ChronoUnit.MINUTES).truncatedTo(ChronoUnit.MICROS));

        assertThatThrownBy(() -> eventService.addReminder(organiser(), event.eventId(), 60))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("That reminder time has already passed");
        assertThat(queue.size()).isZero();
    }

    @Test
    void onlyTheOrganiserOrAGroupAdminChangesRemindersAndOnlyWhileTheEventIsAhead() {
        EventDto event = createEvent("Guarded", inDays(1));
        CurrentUser member = new CurrentUser(SILENT, "USER", "IN-KL", "org-1");

        assertThat(reason(() -> eventService.addReminder(member, event.eventId(), 60))).isEqualTo(Reason.FORBIDDEN);
        GROUPS.join(GROUP, SILENT, "ADMIN");
        ReminderDto byAdmin = eventService.addReminder(member, event.eventId(), 60);
        assertThat(byAdmin.offsetMinutes()).isEqualTo(60);

        eventService.cancelEvent(event.eventId(), ORGANISER);
        assertThat(reason(() -> eventService.addReminder(organiser(), event.eventId(), 30)))
                .isEqualTo(Reason.CONFLICT);
    }

    // --- Helpers ---

    private EventDto createEvent(String title, Instant startsAt) {
        return eventService.createEvent(organiser(), GROUP, new EventRequest(title, null, null, startsAt, null));
    }

    private static CurrentUser organiser() {
        return new CurrentUser(ORGANISER, "USER", "IN-KL", "org-1");
    }

    private ReminderDispatcher dispatcherAt(Instant now) {
        return new ReminderDispatcher(queue, store, reminderRepository, groupServiceClient, properties,
                Clock.fixed(now, ZoneOffset.UTC));
    }

    private Double score(UUID reminderId) {
        return redis.opsForZSet().score(ReminderQueue.KEY, reminderId.toString());
    }

    private Instant sentAt(UUID reminderId) {
        Timestamp sentAt = jdbc.queryForObject("SELECT sent_at FROM event_reminders WHERE id = ?",
                Timestamp.class, reminderId);
        return sentAt == null ? null : sentAt.toInstant();
    }

    private void insertSentReminder(UUID eventId, int offsetMinutes, Instant remindAt) {
        jdbc.update("INSERT INTO event_reminders (event_id, offset_minutes, remind_at, sent_at) VALUES (?, ?, ?, NOW())",
                eventId, offsetMinutes, Timestamp.from(remindAt));
    }

    private static Instant inDays(int days) {
        return Instant.now().plus(days, ChronoUnit.DAYS).truncatedTo(ChronoUnit.MICROS);
    }

    private static Reason reason(Runnable action) {
        return catchThrowableOfType(EventException.class, action::run).getReason();
    }

    private static Server startGroupServer() {
        try {
            return InProcessServerBuilder.forName(SERVER_NAME).addService(GROUPS).build().start();
        } catch (IOException ex) {
            throw new IllegalStateException(ex);
        }
    }

    /** Group Service as far as Events Service uses it. */
    static class FakeGroupService extends GroupServiceGrpc.GroupServiceImplBase {

        final Map<UUID, Map<UUID, String>> roles = new ConcurrentHashMap<>();
        final List<NotifyUsersRequest> reminders = new CopyOnWriteArrayList<>();
        final AtomicBoolean failNotify = new AtomicBoolean();

        void reset() {
            roles.clear();
            reminders.clear();
            failNotify.set(false);
        }

        void join(UUID groupId, UUID userId, String role) {
            roles.computeIfAbsent(groupId, id -> new ConcurrentHashMap<>()).put(userId, role);
        }

        void leave(UUID groupId, UUID userId) {
            roles.getOrDefault(groupId, Map.of()).remove(userId);
        }

        @Override
        public void isMember(IsMemberRequest request, StreamObserver<IsMemberResponse> observer) {
            String role = roles.getOrDefault(UUID.fromString(request.getGroupId()), Map.of())
                    .get(UUID.fromString(request.getUserId()));
            observer.onNext(role == null
                    ? IsMemberResponse.newBuilder().setIsMember(false).build()
                    : IsMemberResponse.newBuilder().setIsMember(true).setRole(role).build());
            observer.onCompleted();
        }

        @Override
        public void getMemberIds(GetMemberIdsRequest request, StreamObserver<GetMemberIdsResponse> observer) {
            observer.onNext(GetMemberIdsResponse.newBuilder()
                    .addAllUserIds(roles.getOrDefault(UUID.fromString(request.getGroupId()), Map.of()).keySet()
                            .stream().map(UUID::toString).toList())
                    .build());
            observer.onCompleted();
        }

        @Override
        public void notifyGroup(NotifyGroupRequest request, StreamObserver<NotifyResponse> observer) {
            observer.onNext(NotifyResponse.newBuilder().setSuccess(true).build());
            observer.onCompleted();
        }

        @Override
        public void notifyUsers(NotifyUsersRequest request, StreamObserver<NotifyResponse> observer) {
            if (failNotify.get()) {
                observer.onError(Status.UNAVAILABLE.asRuntimeException());
                return;
            }
            reminders.add(request);
            observer.onNext(NotifyResponse.newBuilder().setSuccess(true)
                    .setNotifiedCount(request.getUserIdsCount()).build());
            observer.onCompleted();
        }
    }
}
