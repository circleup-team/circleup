package com.circleup.events.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.circleup.common.security.CurrentUser;
import com.circleup.events.events.EventCallMode;
import com.circleup.events.events.EventCallRequest;
import com.circleup.events.events.EventCallResponse;
import com.circleup.events.events.EventCallService;
import com.circleup.events.events.EventDto;
import com.circleup.events.events.EventListResponse;
import com.circleup.events.events.EventRequest;
import com.circleup.events.events.EventRsvpsResponse;
import com.circleup.events.events.EventService;
import com.circleup.events.events.EventStatus;
import com.circleup.events.events.RsvpCounts;
import com.circleup.events.events.RsvpResponse;
import com.circleup.events.exception.EventException;
import com.circleup.events.exception.EventException.Reason;
import com.circleup.events.grpc.client.CallServiceClient;
import com.circleup.events.grpc.client.GroupServiceClient;
import com.circleup.events.reminders.ReminderQueue;
import com.circleup.events.rules.EventRuleService;
import com.circleup.events.rules.UpdateEventRulesRequest;
import com.circleup.proto.call.v1.Call;
import com.circleup.proto.call.v1.CallServiceGrpc;
import com.circleup.proto.call.v1.CallStatus;
import com.circleup.proto.call.v1.StartCallRequest;
import com.circleup.proto.call.v1.StartCallResponse;
import com.circleup.proto.group.GroupServiceGrpc;
import com.circleup.proto.group.IsMemberRequest;
import com.circleup.proto.group.IsMemberResponse;
import com.circleup.proto.group.NotifyGroupRequest;
import com.circleup.proto.group.NotifyResponse;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import io.grpc.stub.StreamObserver;
import java.io.IOException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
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
import java.util.concurrent.atomic.AtomicReference;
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
 * Events, RSVPs and their counts, calling a group (FR-EVT-06) and CancelGroupEvents, against real
 * PostgreSQL and Redis. Group Service and Call Service are in-process gRPC fakes, reached through the
 * real {@link GroupServiceClient} and {@link CallServiceClient}.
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
class EventsIntegrationTest {

    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID OTHER_GROUP = UUID.randomUUID();
    private static final UUID ORGANISER = UUID.randomUUID();
    private static final UUID MEMBER = UUID.randomUUID();
    private static final UUID GROUP_ADMIN = UUID.randomUUID();
    private static final UUID OUTSIDER = UUID.randomUUID();

    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:16-alpine");

    @Container
    static final GenericContainer<?> REDIS = new GenericContainer<>("redis:7-alpine").withExposedPorts(6379);

    static final FakeGroupService GROUPS = new FakeGroupService();
    static final Server GROUP_SERVER = startGroupServer();
    static final FakeCallService CALLS = new FakeCallService();
    static final Server CALL_SERVER = startCallServer();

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
                    GroupServiceGrpc.newBlockingStub(InProcessChannelBuilder.forName("events-it-groups").build()),
                    Duration.ofSeconds(2));
        }

        @Bean
        CallServiceClient callServiceClient() {
            return new CallServiceClient(
                    CallServiceGrpc.newBlockingStub(InProcessChannelBuilder.forName("events-it-calls").build()),
                    Duration.ofSeconds(2));
        }
    }

    @Autowired
    private EventService eventService;
    @Autowired
    private EventCallService eventCallService;
    @Autowired
    private EventRuleService ruleService;
    @Autowired
    private JdbcTemplate jdbc;
    @Autowired
    private StringRedisTemplate redis;

    @AfterAll
    static void stopGroupServer() {
        GROUP_SERVER.shutdownNow();
        CALL_SERVER.shutdownNow();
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
        CALLS.reset();
        GROUPS.join(GROUP, ORGANISER, "MEMBER");
        GROUPS.join(GROUP, MEMBER, "MEMBER");
        GROUPS.join(GROUP, GROUP_ADMIN, "ADMIN");
    }

    // --- FR-EVT-01: create ---

    @Test
    void createsAScheduledEventWithTheOrganiserGoingAndTellsTheOthers() {
        Instant startsAt = inDays(3);
        EventDto event = create(ORGANISER, new EventRequest(
                "  Movie night ", "  Bring snacks ", "   ", startsAt, startsAt.plus(3, ChronoUnit.HOURS)));

        assertThat(event.status()).isEqualTo(EventStatus.SCHEDULED);
        assertThat(event.title()).isEqualTo("Movie night");
        assertThat(event.description()).isEqualTo("Bring snacks");
        assertThat(event.location()).isNull();
        assertThat(event.startsAt()).isEqualTo(startsAt);
        assertThat(event.rsvpCounts()).isEqualTo(new RsvpCounts(1, 0, 0));
        assertThat(event.myRsvp()).isEqualTo(RsvpResponse.GOING);

        Map<String, Object> row = jdbc.queryForMap("SELECT * FROM events WHERE id = ?", event.eventId());
        assertThat(row).containsEntry("group_id", GROUP).containsEntry("created_by", ORGANISER)
                .containsEntry("status", "SCHEDULED").containsEntry("title", "Movie night");
        assertThat(row.get("cancelled_at")).isNull();

        assertThat(GROUPS.notifications).singleElement().satisfies(note -> {
            assertThat(note.getGroupId()).isEqualTo(GROUP.toString());
            assertThat(note.getNotificationType()).isEqualTo(EventService.NOTIFY_CREATED);
            assertThat(note.getExcludeUserIdsList()).containsExactly(ORGANISER.toString());
            assertThat(note.getDataMap()).containsEntry("eventId", event.eventId().toString())
                    .containsEntry("startsAt", startsAt.toString());
        });
        assertThat(eventService.getEvent(event.eventId(), MEMBER).myRsvp()).isNull();
    }

    @Test
    void someoneOutsideTheGroupCanNeitherCreateNorSeeItsEvents() {
        EventDto event = create(ORGANISER, request("Picnic", inDays(1)));

        assertThat(reason(() -> create(OUTSIDER, request("Crash it", inDays(1))))).isEqualTo(Reason.FORBIDDEN);
        assertThat(reason(() -> eventService.listGroupEvents(GROUP, OUTSIDER, "upcoming", 0, 20)))
                .isEqualTo(Reason.FORBIDDEN);
        assertThat(reason(() -> eventService.getEvent(event.eventId(), OUTSIDER))).isEqualTo(Reason.NOT_FOUND);
        assertThat(reason(() -> eventService.answer(event.eventId(), OUTSIDER, RsvpResponse.GOING)))
                .isEqualTo(Reason.NOT_FOUND);
        assertThat(reason(() -> eventService.listAnswers(event.eventId(), OUTSIDER))).isEqualTo(Reason.NOT_FOUND);
        assertThat(count("SELECT count(*) FROM event_rsvps WHERE user_id = ?", OUTSIDER)).isZero();
    }

    @Test
    void anOrgCanTurnEventsOff() {
        ruleService.updateRules(UUID.randomUUID(), "ORG", "org-1", new UpdateEventRulesRequest(false, null, null));

        EventException ex = catchThrowableOfType(EventException.class,
                () -> create(ORGANISER, request("Party", inDays(1))));

        assertThat(ex.getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(count("SELECT count(*) FROM events")).isZero();
        // Someone in another org is not affected.
        eventService.createEvent(new CurrentUser(MEMBER, "USER", "IN-KL", "org-2"), GROUP,
                request("Party", inDays(1)));
    }

    @Test
    void timesMustBeInTheFutureAndInOrder() {
        assertThatThrownBy(() -> create(ORGANISER, request("Too late", Instant.now().minusSeconds(60))))
                .isInstanceOf(IllegalArgumentException.class).hasMessage("startsAt must be in the future");
        Instant startsAt = inDays(1);
        assertThatThrownBy(() -> create(ORGANISER, new EventRequest("Backwards", null, null, startsAt, startsAt)))
                .isInstanceOf(IllegalArgumentException.class).hasMessage("endsAt must be after startsAt");
    }

    // --- R-EVT-2 ---

    @Test
    void aGroupHasAtMostTheAllowedUpcomingEvents() {
        ruleService.updateRules(UUID.randomUUID(), "ORG", "org-1", new UpdateEventRulesRequest(null, 2, null));
        insertEvent(GROUP, Instant.now().minus(2, ChronoUnit.DAYS), "SCHEDULED"); // past: does not count
        insertEvent(GROUP, inDays(5), "CANCELLED");                               // cancelled: does not count
        insertEvent(OTHER_GROUP, inDays(5), "SCHEDULED");                         // other group
        EventDto first = create(ORGANISER, request("One", inDays(1)));
        create(ORGANISER, request("Two", inDays(2)));

        EventException ex = catchThrowableOfType(EventException.class,
                () -> create(ORGANISER, request("Three", inDays(3))));
        assertThat(ex.getReason()).isEqualTo(Reason.CONFLICT);
        assertThat(ex.getMessage()).isEqualTo("This group already has 2 upcoming events, the most allowed");

        eventService.cancelEvent(first.eventId(), ORGANISER);
        create(ORGANISER, request("Three", inDays(3)));
    }

    @Test
    void simultaneousCreationsCannotPassTheLimit() throws Exception {
        ruleService.updateRules(UUID.randomUUID(), "ORG", "org-1", new UpdateEventRulesRequest(null, 3, null));
        int attempts = 8;
        ExecutorService pool = Executors.newFixedThreadPool(attempts);
        CountDownLatch go = new CountDownLatch(1);
        List<Future<Boolean>> results = new ArrayList<>();
        try {
            for (int i = 0; i < attempts; i++) {
                int n = i;
                results.add(pool.submit(() -> {
                    go.await();
                    try {
                        create(ORGANISER, request("Race " + n, inDays(1 + n)));
                        return true;
                    } catch (EventException ex) {
                        assertThat(ex.getReason()).isEqualTo(Reason.CONFLICT);
                        return false;
                    }
                }));
            }
            go.countDown();
            long created = 0;
            for (Future<Boolean> result : results) {
                created += result.get() ? 1 : 0;
            }
            assertThat(created).isEqualTo(3);
        } finally {
            pool.shutdownNow();
        }
        assertThat(count("SELECT count(*) FROM events WHERE group_id = ?", GROUP)).isEqualTo(3);
    }

    // --- FR-EVT-04 and FR-EVT-07: RSVPs and counts ---

    @Test
    void membersAnswerChangeTheirMindAndSeeTheCounts() {
        EventDto event = create(ORGANISER, request("Dinner", inDays(1)));

        EventDto afterMaybe = eventService.answer(event.eventId(), MEMBER, RsvpResponse.MAYBE);
        assertThat(afterMaybe.rsvpCounts()).isEqualTo(new RsvpCounts(1, 1, 0));
        assertThat(afterMaybe.myRsvp()).isEqualTo(RsvpResponse.MAYBE);

        eventService.answer(event.eventId(), GROUP_ADMIN, RsvpResponse.NOT_GOING);
        EventDto afterChange = eventService.answer(event.eventId(), MEMBER, RsvpResponse.GOING);
        assertThat(afterChange.rsvpCounts()).isEqualTo(new RsvpCounts(2, 0, 1));
        assertThat(count("SELECT count(*) FROM event_rsvps WHERE event_id = ?", event.eventId())).isEqualTo(3);

        EventRsvpsResponse answers = eventService.listAnswers(event.eventId(), ORGANISER);
        assertThat(answers.counts()).isEqualTo(new RsvpCounts(2, 0, 1));
        assertThat(answers.items()).extracting(EventRsvpsResponse.Rsvp::userId)
                .containsExactly(ORGANISER, GROUP_ADMIN, MEMBER);

        eventService.withdrawAnswer(event.eventId(), MEMBER);
        eventService.withdrawAnswer(event.eventId(), MEMBER);
        EventDto afterWithdraw = eventService.getEvent(event.eventId(), MEMBER);
        assertThat(afterWithdraw.rsvpCounts()).isEqualTo(new RsvpCounts(1, 0, 1));
        assertThat(afterWithdraw.myRsvp()).isNull();
    }

    @Test
    void answersCloseWhenTheEventIsCancelledOrHasStarted() {
        EventDto cancelled = create(ORGANISER, request("Called off", inDays(1)));
        eventService.cancelEvent(cancelled.eventId(), ORGANISER);
        UUID started = insertEvent(GROUP, Instant.now().minusSeconds(600), "SCHEDULED");

        EventException ex = catchThrowableOfType(EventException.class,
                () -> eventService.answer(cancelled.eventId(), MEMBER, RsvpResponse.GOING));
        assertThat(ex.getReason()).isEqualTo(Reason.CONFLICT);
        assertThat(ex.getMessage()).isEqualTo("This event is cancelled");
        ex = catchThrowableOfType(EventException.class,
                () -> eventService.answer(started, MEMBER, RsvpResponse.GOING));
        assertThat(ex.getMessage()).isEqualTo("This event has already started");
        assertThat(reason(() -> eventService.withdrawAnswer(started, MEMBER))).isEqualTo(Reason.CONFLICT);
    }

    // --- FR-EVT-02: edit ---

    @Test
    void movingAnEventMovesItsRemindersAndTellsTheOthers() {
        EventDto event = create(ORGANISER, request("Meetup", inDays(2)));
        Instant sentAt = Instant.now().truncatedTo(ChronoUnit.MICROS);
        insertReminder(event.eventId(), 60, event.startsAt().minus(60, ChronoUnit.MINUTES), sentAt);
        insertReminder(event.eventId(), 1440, event.startsAt().minus(1, ChronoUnit.DAYS), null);
        GROUPS.notifications.clear();

        Instant newStart = inDays(5);
        EventDto updated = eventService.updateEvent(event.eventId(), ORGANISER,
                new EventRequest("Meetup v2", "Moved", "Cafe", newStart, null));

        assertThat(updated.title()).isEqualTo("Meetup v2");
        assertThat(updated.location()).isEqualTo("Cafe");
        assertThat(updated.startsAt()).isEqualTo(newStart);
        assertThat(updated.updatedAt()).isAfter(event.updatedAt());
        assertThat(updated.rsvpCounts()).isEqualTo(new RsvpCounts(1, 0, 0));
        List<Map<String, Object>> reminders = jdbc.queryForList(
                "SELECT offset_minutes, remind_at, sent_at FROM event_reminders WHERE event_id = ? "
                        + "ORDER BY offset_minutes", event.eventId());
        assertThat(reminders).hasSize(2);
        assertThat(instant(reminders.get(0).get("remind_at"))).isEqualTo(newStart.minus(60, ChronoUnit.MINUTES));
        assertThat(reminders.get(0).get("sent_at")).as("due again later, so sent again").isNull();
        assertThat(instant(reminders.get(1).get("remind_at"))).isEqualTo(newStart.minus(1, ChronoUnit.DAYS));
        assertThat(GROUPS.notifications).singleElement().satisfies(note -> {
            assertThat(note.getNotificationType()).isEqualTo(EventService.NOTIFY_UPDATED);
            assertThat(note.getExcludeUserIdsList()).containsExactly(ORGANISER.toString());
        });
    }

    @Test
    void onlyTheOrganiserOrAGroupAdminMayChangeAnEvent() {
        EventDto event = create(ORGANISER, request("Hike", inDays(1)));
        EventRequest edit = request("Hike, longer", inDays(2));

        assertThat(reason(() -> eventService.updateEvent(event.eventId(), MEMBER, edit))).isEqualTo(Reason.FORBIDDEN);
        assertThat(reason(() -> eventService.cancelEvent(event.eventId(), MEMBER))).isEqualTo(Reason.FORBIDDEN);
        assertThat(reason(() -> eventService.deleteEvent(event.eventId(), MEMBER))).isEqualTo(Reason.FORBIDDEN);
        assertThat(eventService.getEvent(event.eventId(), MEMBER).title()).isEqualTo("Hike");

        assertThat(eventService.updateEvent(event.eventId(), GROUP_ADMIN, edit).title()).isEqualTo("Hike, longer");
        // An organiser who left the group has no say any more.
        GROUPS.leave(GROUP, ORGANISER);
        assertThat(reason(() -> eventService.cancelEvent(event.eventId(), ORGANISER))).isEqualTo(Reason.NOT_FOUND);
    }

    @Test
    void anEventThatStartedOrWasCancelledCannotBeEdited() {
        UUID started = insertEvent(GROUP, Instant.now().minusSeconds(60), "SCHEDULED");
        EventDto cancelled = create(ORGANISER, request("Gone", inDays(1)));
        eventService.cancelEvent(cancelled.eventId(), ORGANISER);

        assertThat(reason(() -> eventService.updateEvent(started, ORGANISER, request("Late edit", inDays(1)))))
                .isEqualTo(Reason.CONFLICT);
        assertThat(reason(() -> eventService.updateEvent(cancelled.eventId(), ORGANISER,
                request("Revive", inDays(1))))).isEqualTo(Reason.CONFLICT);
    }

    // --- FR-EVT-03: cancel and delete ---

    @Test
    void cancellingKeepsTheEventAndItsAnswersButDropsPendingReminders() {
        EventDto event = create(ORGANISER, request("Concert", inDays(2)));
        eventService.answer(event.eventId(), MEMBER, RsvpResponse.MAYBE);
        insertReminder(event.eventId(), 2880, Instant.now().minusSeconds(60), Instant.now());
        insertReminder(event.eventId(), 60, event.startsAt().minus(60, ChronoUnit.MINUTES), null);
        GROUPS.notifications.clear();

        EventDto cancelled = eventService.cancelEvent(event.eventId(), GROUP_ADMIN);

        assertThat(cancelled.status()).isEqualTo(EventStatus.CANCELLED);
        assertThat(cancelled.cancelledAt()).isNotNull();
        assertThat(cancelled.rsvpCounts()).isEqualTo(new RsvpCounts(1, 1, 0));
        assertThat(jdbc.queryForList("SELECT offset_minutes FROM event_reminders WHERE event_id = ?",
                Integer.class, event.eventId())).containsExactly(2880);
        assertThat(GROUPS.notifications).singleElement().satisfies(note -> {
            assertThat(note.getNotificationType()).isEqualTo(EventService.NOTIFY_CANCELLED);
            assertThat(note.getExcludeUserIdsList()).containsExactly(GROUP_ADMIN.toString());
        });

        EventException again = catchThrowableOfType(EventException.class,
                () -> eventService.cancelEvent(event.eventId(), ORGANISER));
        assertThat(again.getReason()).isEqualTo(Reason.CONFLICT);
        assertThat(again.getMessage()).isEqualTo("This event is already cancelled");
    }

    @Test
    void anEventThatIsOverCannotBeCancelled() {
        UUID over = insertEvent(GROUP, Instant.now().minus(1, ChronoUnit.DAYS), "SCHEDULED");

        EventException ex = catchThrowableOfType(EventException.class, () -> eventService.cancelEvent(over, ORGANISER));

        assertThat(ex.getReason()).isEqualTo(Reason.CONFLICT);
        assertThat(ex.getMessage()).isEqualTo("This event is already over");
    }

    @Test
    void deletingRemovesTheEventWithItsAnswersAndReminders() {
        EventDto event = create(ORGANISER, request("Quiz", inDays(1)));
        eventService.answer(event.eventId(), MEMBER, RsvpResponse.GOING);
        insertReminder(event.eventId(), 30, event.startsAt().minus(30, ChronoUnit.MINUTES), null);
        UUID past = insertEvent(GROUP, Instant.now().minus(3, ChronoUnit.DAYS), "SCHEDULED");
        GROUPS.notifications.clear();

        eventService.deleteEvent(event.eventId(), ORGANISER);
        eventService.deleteEvent(past, GROUP_ADMIN);

        assertThat(count("SELECT count(*) FROM events")).isZero();
        assertThat(count("SELECT count(*) FROM event_rsvps")).isZero();
        assertThat(count("SELECT count(*) FROM event_reminders")).isZero();
        assertThat(GROUPS.notifications).as("only the event that was still on is announced")
                .singleElement().satisfies(note -> {
                    assertThat(note.getNotificationType()).isEqualTo(EventService.NOTIFY_CANCELLED);
                    assertThat(note.getDataMap()).containsEntry("eventId", event.eventId().toString());
                });
        assertThat(reason(() -> eventService.getEvent(event.eventId(), ORGANISER))).isEqualTo(Reason.NOT_FOUND);
    }

    // --- Lists ---

    @Test
    void listsUpcomingEventsSoonestFirstAndPastEventsLatestFirst() {
        EventDto later = create(ORGANISER, request("Later", inDays(4)));
        EventDto sooner = create(ORGANISER, request("Sooner", inDays(1)));
        EventDto cancelled = create(ORGANISER, request("Off", inDays(2)));
        eventService.cancelEvent(cancelled.eventId(), ORGANISER);
        UUID ongoing = insertEvent(GROUP, Instant.now().minusSeconds(600), Instant.now().plusSeconds(3600));
        UUID lastWeek = insertEvent(GROUP, Instant.now().minus(7, ChronoUnit.DAYS), "SCHEDULED");
        UUID yesterday = insertEvent(GROUP, Instant.now().minus(1, ChronoUnit.DAYS), "SCHEDULED");
        insertEvent(OTHER_GROUP, inDays(1), "SCHEDULED");

        EventListResponse upcoming = eventService.listGroupEvents(GROUP, MEMBER, "upcoming", 0, 20);
        assertThat(upcoming.items()).extracting(EventDto::eventId)
                .containsExactly(ongoing, sooner.eventId(), cancelled.eventId(), later.eventId());
        assertThat(upcoming.total()).isEqualTo(4);
        assertThat(upcoming.items().get(1).rsvpCounts()).isEqualTo(new RsvpCounts(1, 0, 0));

        EventListResponse past = eventService.listGroupEvents(GROUP, MEMBER, "PAST", 0, 20);
        assertThat(past.items()).extracting(EventDto::eventId).containsExactly(yesterday, lastWeek);

        EventListResponse secondPage = eventService.listGroupEvents(GROUP, MEMBER, "upcoming", 1, 3);
        assertThat(secondPage.items()).extracting(EventDto::eventId).containsExactly(later.eventId());
        assertThat(secondPage.page()).isEqualTo(1);
        assertThat(secondPage.size()).isEqualTo(3);
        assertThat(secondPage.total()).isEqualTo(4);
    }

    @Test
    void myUpcomingEventsAreThoseIAmGoingToOrMightGoToInAnyGroup() {
        GROUPS.join(OTHER_GROUP, MEMBER, "OWNER");
        EventDto going = create(ORGANISER, request("Going", inDays(3)));
        EventDto maybe = create(ORGANISER, request("Maybe", inDays(1)));
        EventDto notGoing = create(ORGANISER, request("Not going", inDays(2)));
        EventDto unanswered = create(ORGANISER, request("Unanswered", inDays(2)));
        EventDto cancelled = create(ORGANISER, request("Cancelled", inDays(2)));
        EventDto ownEvent = eventService.createEvent(new CurrentUser(MEMBER, "USER", "IN-KL"), OTHER_GROUP,
                request("Own event elsewhere", inDays(6)));
        eventService.answer(going.eventId(), MEMBER, RsvpResponse.GOING);
        eventService.answer(maybe.eventId(), MEMBER, RsvpResponse.MAYBE);
        eventService.answer(notGoing.eventId(), MEMBER, RsvpResponse.NOT_GOING);
        eventService.answer(cancelled.eventId(), MEMBER, RsvpResponse.GOING);
        eventService.cancelEvent(cancelled.eventId(), ORGANISER);

        EventListResponse mine = eventService.listMyUpcomingEvents(MEMBER, 0, 20);

        assertThat(mine.items()).extracting(EventDto::eventId)
                .containsExactly(maybe.eventId(), going.eventId(), ownEvent.eventId())
                .doesNotContain(unanswered.eventId());
        assertThat(mine.items()).extracting(EventDto::myRsvp)
                .containsExactly(RsvpResponse.MAYBE, RsvpResponse.GOING, RsvpResponse.GOING);
        assertThat(mine.total()).isEqualTo(3);
    }

    // --- FR-EVT-06: call the group ---

    @Test
    void theOrganiserStartsTheEventsCallThroughCallService() {
        EventDto event = create(ORGANISER, request("Stand-up", inDays(1)));
        GROUPS.notifications.clear();

        EventCallResponse response = eventCallService.callGroup(user(ORGANISER), event.eventId(),
                new EventCallRequest(EventCallMode.CALL, EventCallRequest.CallType.VIDEO));

        assertThat(response.mode()).isEqualTo(EventCallMode.CALL);
        assertThat(response.call().groupId()).isEqualTo(GROUP);
        assertThat(response.call().status()).isEqualTo("RINGING");
        assertThat(response.call().type()).isEqualTo("VIDEO");
        assertThat(CALLS.requests).singleElement().satisfies(start -> {
            assertThat(start.getGroupId()).isEqualTo(GROUP.toString());
            assertThat(start.getStartedBy()).isEqualTo(ORGANISER.toString());
            assertThat(start.getEventId()).isEqualTo(event.eventId().toString());
            assertThat(start.getRegion()).isEqualTo("IN-KL");
            assertThat(start.getOrgId()).isEqualTo("org-1");
        });
        assertThat(GROUPS.notifications).as("Call Service rings the members").isEmpty();
    }

    @Test
    void notifyTellsTheOtherMembersToJoin() {
        EventDto event = create(ORGANISER, request("Book club", inDays(1)));
        GROUPS.notifications.clear();

        EventCallResponse response = eventCallService.callGroup(user(GROUP_ADMIN), event.eventId(),
                new EventCallRequest(EventCallMode.NOTIFY, null));

        assertThat(response.notifiedCount()).isEqualTo(2);
        assertThat(response.call()).isNull();
        assertThat(GROUPS.notifications).singleElement().satisfies(note -> {
            assertThat(note.getNotificationType()).isEqualTo(EventCallService.NOTIFY_CALL);
            assertThat(note.getMessage()).isEqualTo("Join now: Book club");
            assertThat(note.getExcludeUserIdsList()).containsExactly(GROUP_ADMIN.toString());
            assertThat(note.getDataMap()).containsEntry("eventId", event.eventId().toString())
                    .containsEntry("calledBy", GROUP_ADMIN.toString());
        });
        assertThat(CALLS.requests).isEmpty();
    }

    @Test
    void callingTheGroupIsForTheOrganiserOrAdminsOfAnEventThatIsStillOn() {
        EventDto event = create(ORGANISER, request("Run", inDays(1)));
        EventCallRequest call = new EventCallRequest(EventCallMode.CALL, null);

        assertThat(reason(() -> eventCallService.callGroup(user(MEMBER), event.eventId(), call)))
                .isEqualTo(Reason.FORBIDDEN);
        assertThat(reason(() -> eventCallService.callGroup(user(OUTSIDER), event.eventId(), call)))
                .isEqualTo(Reason.NOT_FOUND);
        UUID over = insertEvent(GROUP, Instant.now().minus(1, ChronoUnit.DAYS), "SCHEDULED");
        assertThat(reason(() -> eventCallService.callGroup(user(ORGANISER), over, call))).isEqualTo(Reason.CONFLICT);
        eventService.cancelEvent(event.eventId(), ORGANISER);
        assertThat(reason(() -> eventCallService.callGroup(user(ORGANISER), event.eventId(), call)))
                .isEqualTo(Reason.CONFLICT);
        assertThat(CALLS.requests).isEmpty();
    }

    @Test
    void aGroupThatAlreadyHasACallIsAConflict() {
        EventDto event = create(ORGANISER, request("Jam", inDays(1)));
        CALLS.failWith.set(Status.ALREADY_EXISTS.withDescription("This group already has a call in progress"));

        EventException ex = catchThrowableOfType(EventException.class, () -> eventCallService.callGroup(
                user(ORGANISER), event.eventId(), new EventCallRequest(EventCallMode.CALL, null)));

        assertThat(ex.getReason()).isEqualTo(Reason.CONFLICT);
        assertThat(ex.getMessage()).isEqualTo("This group already has a call in progress");
    }

    // --- CancelGroupEvents ---

    @Test
    void cancelGroupEventsCancelsWhatIsStillOnAndDropsPendingReminders() {
        EventDto soon = create(ORGANISER, request("Soon", inDays(1)));
        EventDto later = create(ORGANISER, request("Later", inDays(3)));
        UUID ongoing = insertEvent(GROUP, Instant.now().minusSeconds(600), Instant.now().plusSeconds(3600));
        UUID past = insertEvent(GROUP, Instant.now().minus(2, ChronoUnit.DAYS), "SCHEDULED");
        EventDto alreadyCancelled = create(ORGANISER, request("Off", inDays(2)));
        eventService.cancelEvent(alreadyCancelled.eventId(), ORGANISER);
        GROUPS.join(OTHER_GROUP, ORGANISER, "MEMBER");
        UUID elsewhere = eventService.createEvent(user(ORGANISER), OTHER_GROUP, request("Elsewhere", inDays(1)))
                .eventId();
        eventService.answer(soon.eventId(), MEMBER, RsvpResponse.GOING);
        UUID pending = eventService.addReminder(user(ORGANISER), soon.eventId(), 60).reminderId();
        eventService.addReminder(user(ORGANISER), later.eventId(), 30);
        insertReminder(later.eventId(), 2880, Instant.now().minusSeconds(60), Instant.now());
        UUID otherGroupReminder = eventService.addReminder(user(ORGANISER), elsewhere, 120).reminderId();
        assertThat(redis.opsForZSet().size(ReminderQueue.KEY)).isEqualTo(3);
        GROUPS.notifications.clear();

        assertThat(eventService.cancelGroupEvents(GROUP)).isEqualTo(3);

        assertThat(jdbc.queryForList("SELECT id FROM events WHERE status = 'CANCELLED' AND group_id = ?",
                UUID.class, GROUP))
                .containsExactlyInAnyOrder(soon.eventId(), later.eventId(), ongoing, alreadyCancelled.eventId());
        assertThat(jdbc.queryForObject("SELECT status FROM events WHERE id = ?", String.class, past))
                .isEqualTo("SCHEDULED");
        assertThat(jdbc.queryForObject("SELECT status FROM events WHERE id = ?", String.class, elsewhere))
                .isEqualTo("SCHEDULED");
        assertThat(jdbc.queryForList("SELECT offset_minutes FROM event_reminders WHERE event_id IN (?, ?)",
                Integer.class, soon.eventId(), later.eventId())).as("only the one already sent").containsExactly(2880);
        assertThat(redis.opsForZSet().range(ReminderQueue.KEY, 0, -1))
                .containsExactly(otherGroupReminder.toString())
                .doesNotContain(pending.toString());
        assertThat(eventService.getEvent(soon.eventId(), MEMBER).rsvpCounts()).isEqualTo(new RsvpCounts(2, 0, 0));
        assertThat(GROUPS.notifications).as("Group Service tells the members itself").isEmpty();

        assertThat(eventService.cancelGroupEvents(GROUP)).as("a repeat").isZero();
        assertThat(eventService.cancelGroupEvents(UUID.randomUUID())).isZero();
    }

    @Test
    void aGroupWhoseEventsWereCancelledCanNoLongerUseThem() {
        EventDto event = create(ORGANISER, request("Trip", inDays(1)));

        eventService.cancelGroupEvents(GROUP);

        assertThat(reason(() -> eventService.answer(event.eventId(), MEMBER, RsvpResponse.GOING)))
                .isEqualTo(Reason.CONFLICT);
        assertThat(reason(() -> eventCallService.callGroup(user(ORGANISER), event.eventId(),
                new EventCallRequest(EventCallMode.NOTIFY, null)))).isEqualTo(Reason.CONFLICT);
    }

    // --- Group Service ---

    @Test
    void aFailedNotificationDoesNotUndoTheChange() {
        GROUPS.failNotify.set(true);

        EventDto event = create(ORGANISER, request("Quiet launch", inDays(1)));

        assertThat(count("SELECT count(*) FROM events WHERE id = ?", event.eventId())).isEqualTo(1);
        assertThat(eventService.cancelEvent(event.eventId(), ORGANISER).status()).isEqualTo(EventStatus.CANCELLED);
    }

    @Test
    void nothingIsCreatedWhileMembershipCannotBeChecked() {
        GROUPS.failIsMember.set(true);

        assertThat(reason(() -> create(ORGANISER, request("Blind", inDays(1))))).isEqualTo(Reason.UNAVAILABLE);
        assertThat(count("SELECT count(*) FROM events")).isZero();
    }

    // --- Helpers ---

    private EventDto create(UUID userId, EventRequest request) {
        return eventService.createEvent(new CurrentUser(userId, "USER", "IN-KL", "org-1"), GROUP, request);
    }

    private static CurrentUser user(UUID userId) {
        return new CurrentUser(userId, "USER", "IN-KL", "org-1");
    }

    @Test
    void aPointOnTheMapIsKeptChangedAndCleared() {
        EventDto event = eventService.createEvent(user(ORGANISER), GROUP,
                new EventRequest("Picnic", null, "Lal Bagh", inDays(2), null, 12.9507, 77.5848));
        assertThat(eventService.getEvent(event.eventId(), ORGANISER))
                .satisfies(kept -> {
                    assertThat(kept.latitude()).isEqualTo(12.9507);
                    assertThat(kept.longitude()).isEqualTo(77.5848);
                });

        EventDto cleared = eventService.updateEvent(event.eventId(), ORGANISER,
                new EventRequest("Picnic", null, "Lal Bagh", inDays(2), null));
        assertThat(cleared.latitude()).isNull();
        assertThat(cleared.longitude()).isNull();
    }

    private static EventRequest request(String title, Instant startsAt) {
        return new EventRequest(title, null, null, startsAt, null);
    }

    private static Instant inDays(int days) {
        return Instant.now().plus(days, ChronoUnit.DAYS).truncatedTo(ChronoUnit.MICROS);
    }

    private static Reason reason(Runnable action) {
        return catchThrowableOfType(EventException.class, action::run).getReason();
    }

    private long count(String sql, Object... args) {
        return jdbc.queryForObject(sql, Long.class, args);
    }

    /** An event the API could not create, such as one that has already started. */
    private UUID insertEvent(UUID groupId, Instant startsAt, String status) {
        return jdbc.queryForObject("""
                INSERT INTO events (group_id, title, starts_at, status, created_by, cancelled_at)
                VALUES (?, 'Inserted', ?, ?, ?, CASE WHEN ? = 'CANCELLED' THEN NOW() END)
                RETURNING id
                """, UUID.class, groupId, Timestamp.from(startsAt), status, ORGANISER, status);
    }

    private UUID insertEvent(UUID groupId, Instant startsAt, Instant endsAt) {
        return jdbc.queryForObject("""
                INSERT INTO events (group_id, title, starts_at, ends_at, created_by)
                VALUES (?, 'Inserted', ?, ?, ?) RETURNING id
                """, UUID.class, groupId, Timestamp.from(startsAt), Timestamp.from(endsAt), ORGANISER);
    }

    private void insertReminder(UUID eventId, int offsetMinutes, Instant remindAt, Instant sentAt) {
        jdbc.update("INSERT INTO event_reminders (event_id, offset_minutes, remind_at, sent_at) VALUES (?, ?, ?, ?)",
                eventId, offsetMinutes, Timestamp.from(remindAt), sentAt == null ? null : Timestamp.from(sentAt));
    }

    private static Instant instant(Object value) {
        return value instanceof Timestamp ts ? ts.toInstant() : ((java.time.OffsetDateTime) value).toInstant();
    }

    private static Server startGroupServer() {
        try {
            return InProcessServerBuilder.forName("events-it-groups").addService(GROUPS).build().start();
        } catch (IOException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private static Server startCallServer() {
        try {
            return InProcessServerBuilder.forName("events-it-calls").addService(CALLS).build().start();
        } catch (IOException ex) {
            throw new IllegalStateException(ex);
        }
    }

    /** Call Service's StartCall: answers with a ringing call, or fails as told. */
    static class FakeCallService extends CallServiceGrpc.CallServiceImplBase {

        final List<StartCallRequest> requests = new CopyOnWriteArrayList<>();
        final AtomicReference<Status> failWith = new AtomicReference<>();

        void reset() {
            requests.clear();
            failWith.set(null);
        }

        @Override
        public void startCall(StartCallRequest request, StreamObserver<StartCallResponse> observer) {
            if (failWith.get() != null) {
                observer.onError(failWith.get().asRuntimeException());
                return;
            }
            requests.add(request);
            Instant now = Instant.now();
            observer.onNext(StartCallResponse.newBuilder().setCall(Call.newBuilder()
                    .setCallId(UUID.randomUUID().toString())
                    .setGroupId(request.getGroupId())
                    .setType(request.getType())
                    .setStatus(CallStatus.CALL_STATUS_RINGING)
                    .setStartedBy(request.getStartedBy())
                    .setEventId(request.getEventId())
                    .setStartedAt(com.google.protobuf.Timestamp.newBuilder()
                            .setSeconds(now.getEpochSecond()).setNanos(now.getNano()).build())
                    .build()).build());
            observer.onCompleted();
        }
    }

    /** Group Service as far as Events Service uses it. */
    static class FakeGroupService extends GroupServiceGrpc.GroupServiceImplBase {

        final Map<UUID, Map<UUID, String>> roles = new ConcurrentHashMap<>();
        final List<NotifyGroupRequest> notifications = new CopyOnWriteArrayList<>();
        final AtomicBoolean failNotify = new AtomicBoolean();
        final AtomicBoolean failIsMember = new AtomicBoolean();

        void reset() {
            roles.clear();
            notifications.clear();
            failNotify.set(false);
            failIsMember.set(false);
        }

        void join(UUID groupId, UUID userId, String role) {
            roles.computeIfAbsent(groupId, id -> new ConcurrentHashMap<>()).put(userId, role);
        }

        void leave(UUID groupId, UUID userId) {
            roles.getOrDefault(groupId, Map.of()).remove(userId);
        }

        @Override
        public void isMember(IsMemberRequest request, StreamObserver<IsMemberResponse> observer) {
            if (failIsMember.get()) {
                observer.onError(Status.UNAVAILABLE.asRuntimeException());
                return;
            }
            String role = roles.getOrDefault(UUID.fromString(request.getGroupId()), Map.of())
                    .get(UUID.fromString(request.getUserId()));
            observer.onNext(role == null
                    ? IsMemberResponse.newBuilder().setIsMember(false).build()
                    : IsMemberResponse.newBuilder().setIsMember(true).setRole(role).build());
            observer.onCompleted();
        }

        @Override
        public void notifyGroup(NotifyGroupRequest request, StreamObserver<NotifyResponse> observer) {
            if (failNotify.get()) {
                observer.onError(Status.UNAVAILABLE.asRuntimeException());
                return;
            }
            notifications.add(request);
            observer.onNext(NotifyResponse.newBuilder().setSuccess(true).setNotifiedCount(2).build());
            observer.onCompleted();
        }
    }
}
