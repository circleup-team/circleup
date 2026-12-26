package com.circleup.events.api;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.common.security.CurrentUser;
import com.circleup.events.config.EventsSecurityConfig;
import com.circleup.events.events.EventController;
import com.circleup.events.events.EventDto;
import com.circleup.events.events.EventListResponse;
import com.circleup.events.events.EventRequest;
import com.circleup.events.events.EventRsvpsResponse;
import com.circleup.events.events.EventService;
import com.circleup.events.events.EventStatus;
import com.circleup.events.events.RsvpCounts;
import com.circleup.events.events.RsvpResponse;
import com.circleup.events.exception.EventException;
import com.circleup.events.exception.SecurityErrorHandlers;
import com.circleup.events.reminders.EventRemindersResponse;
import com.circleup.events.reminders.ReminderDto;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(EventController.class)
@Import({EventsSecurityConfig.class, SecurityErrorHandlers.class})
class EventControllerTest {

    private static final UUID USER_ID = UUID.randomUUID();
    private static final CurrentUser CURRENT = new CurrentUser(USER_ID, "USER", "IN-KL", "org-1");
    private static final Authentication USER = login(CURRENT);
    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID EVENT = UUID.randomUUID();
    private static final String GROUP_EVENTS = "/api/v1/groups/" + GROUP + "/events";
    private static final String EVENT_PATH = "/api/v1/events/" + EVENT;
    private static final Instant STARTS = Instant.parse("2027-01-10T18:00:00Z");
    private static final EventDto DTO = new EventDto(EVENT, GROUP, "Picnic", null, "Park", STARTS, null,
            EventStatus.SCHEDULED, USER_ID, Instant.parse("2026-12-22T10:00:00Z"),
            Instant.parse("2026-12-22T10:00:00Z"), null, new RsvpCounts(3, 1, 0), RsvpResponse.GOING);

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private EventService eventService;

    @Test
    void createsAnEventAndAnswers201() throws Exception {
        EventRequest request = new EventRequest("Picnic", null, "Park", STARTS, null);
        when(eventService.createEvent(CURRENT, GROUP, request)).thenReturn(DTO);

        mockMvc.perform(post(GROUP_EVENTS).with(authentication(USER)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Picnic\",\"location\":\"Park\",\"startsAt\":\"2027-01-10T18:00:00Z\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.eventId").value(EVENT.toString()))
                .andExpect(jsonPath("$.groupId").value(GROUP.toString()))
                .andExpect(jsonPath("$.status").value("SCHEDULED"))
                .andExpect(jsonPath("$.startsAt").value("2027-01-10T18:00:00Z"))
                .andExpect(jsonPath("$.rsvpCounts.going").value(3))
                .andExpect(jsonPath("$.rsvpCounts.maybe").value(1))
                .andExpect(jsonPath("$.rsvpCounts.notGoing").value(0))
                .andExpect(jsonPath("$.myRsvp").value("GOING"));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "{}",
            "{\"title\":\"  \",\"startsAt\":\"2027-01-10T18:00:00Z\"}",
            "{\"title\":\"Picnic\"}",
            "{\"title\":\"Picnic\",\"startsAt\":\"next week\"}",
            "{not json",
            ""})
    void answers400ToAnInvalidBody(String body) throws Exception {
        mockMvc.perform(post(GROUP_EVENTS).with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
        verifyNoInteractions(eventService);
    }

    @ParameterizedTest
    @ValueSource(strings = {"\"latitude\":91,\"longitude\":10", "\"latitude\":10,\"longitude\":-181"})
    void answers400ToAPointThatIsNotOnEarth(String point) throws Exception {
        mockMvc.perform(post(GROUP_EVENTS).with(authentication(USER)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Picnic\",\"startsAt\":\"2027-01-10T18:00:00Z\"," + point + "}"))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(eventService);
    }

    @Test
    void answers400ToATitleThatIsTooLong() throws Exception {
        mockMvc.perform(post(GROUP_EVENTS).with(authentication(USER)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"" + "x".repeat(201) + "\",\"startsAt\":\"2027-01-10T18:00:00Z\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors[0].field").value("title"));
        verifyNoInteractions(eventService);
    }

    @Test
    void answers400ToTimesTheServiceRefuses() throws Exception {
        when(eventService.createEvent(eq(CURRENT), eq(GROUP), any()))
                .thenThrow(new IllegalArgumentException("startsAt must be in the future"));

        mockMvc.perform(post(GROUP_EVENTS).with(authentication(USER)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Picnic\",\"startsAt\":\"2020-01-10T18:00:00Z\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("startsAt must be in the future"));
    }

    @ParameterizedTest
    @EnumSource(EventException.Reason.class)
    void answersEachRefusalWithItsStatusAndMessage(EventException.Reason reason) throws Exception {
        when(eventService.cancelEvent(EVENT, USER_ID)).thenThrow(new EventException(reason, "Because"));

        mockMvc.perform(post(EVENT_PATH + "/cancel").with(authentication(USER)))
                .andExpect(status().is(reason.httpStatus().value()))
                .andExpect(jsonPath("$.message").value("Because"))
                .andExpect(jsonPath("$.path").value(EVENT_PATH + "/cancel"));
    }

    @Test
    void listsTheGroupsUpcomingEventsByDefault() throws Exception {
        when(eventService.listGroupEvents(GROUP, USER_ID, "upcoming", 0, 20))
                .thenReturn(new EventListResponse(List.of(DTO), 0, 20, 1));

        mockMvc.perform(get(GROUP_EVENTS).with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].eventId").value(EVENT.toString()))
                .andExpect(jsonPath("$.total").value(1));

        when(eventService.listGroupEvents(GROUP, USER_ID, "past", 2, 5))
                .thenReturn(new EventListResponse(List.of(), 2, 5, 3));
        mockMvc.perform(get(GROUP_EVENTS + "?when=past&page=2&size=5").with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.page").value(2))
                .andExpect(jsonPath("$.items").isEmpty());
    }

    @Test
    void answers400ToAPageThatIsNotANumber() throws Exception {
        mockMvc.perform(get(GROUP_EVENTS + "?page=first").with(authentication(USER)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("page is not valid"));
        verifyNoInteractions(eventService);
    }

    @Test
    void listsMyUpcomingEvents() throws Exception {
        when(eventService.listMyUpcomingEvents(USER_ID, 0, 20))
                .thenReturn(new EventListResponse(List.of(DTO), 0, 20, 1));

        mockMvc.perform(get("/api/v1/events/me/upcoming").with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].title").value("Picnic"));
    }

    @Test
    void readsEditsAndDeletesAnEvent() throws Exception {
        when(eventService.getEvent(EVENT, USER_ID)).thenReturn(DTO);
        when(eventService.updateEvent(EVENT, USER_ID, new EventRequest("Picnic", null, "Park", STARTS, null)))
                .thenReturn(DTO);

        mockMvc.perform(get(EVENT_PATH).with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.location").value("Park"));
        mockMvc.perform(put(EVENT_PATH).with(authentication(USER)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Picnic\",\"location\":\"Park\",\"startsAt\":\"2027-01-10T18:00:00Z\"}"))
                .andExpect(status().isOk());
        mockMvc.perform(delete(EVENT_PATH).with(authentication(USER)))
                .andExpect(status().isNoContent())
                .andExpect(content().string(""));
        verify(eventService).deleteEvent(EVENT, USER_ID);
    }

    @Test
    void answersAndWithdrawsAnRsvp() throws Exception {
        when(eventService.answer(EVENT, USER_ID, RsvpResponse.NOT_GOING)).thenReturn(DTO);

        mockMvc.perform(put(EVENT_PATH + "/rsvp").with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"response\":\"NOT_GOING\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rsvpCounts.going").value(3));
        mockMvc.perform(delete(EVENT_PATH + "/rsvp").with(authentication(USER)))
                .andExpect(status().isNoContent());
        verify(eventService).withdrawAnswer(EVENT, USER_ID);
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "{\"response\":\"YES\"}", "{\"response\":null}"})
    void answers400ToAnInvalidRsvp(String body) throws Exception {
        mockMvc.perform(put(EVENT_PATH + "/rsvp").with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(eventService);
    }

    @Test
    void listsTheAnswersWithTheirCounts() throws Exception {
        UUID other = UUID.randomUUID();
        when(eventService.listAnswers(EVENT, USER_ID)).thenReturn(new EventRsvpsResponse(EVENT,
                new RsvpCounts(1, 1, 0), List.of(
                new EventRsvpsResponse.Rsvp(USER_ID, RsvpResponse.GOING, Instant.parse("2026-12-22T10:00:00Z")),
                new EventRsvpsResponse.Rsvp(other, RsvpResponse.MAYBE, Instant.parse("2026-12-22T11:00:00Z")))));

        mockMvc.perform(get(EVENT_PATH + "/rsvps").with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.counts.going").value(1))
                .andExpect(jsonPath("$.counts.maybe").value(1))
                .andExpect(jsonPath("$.items[1].userId").value(other.toString()))
                .andExpect(jsonPath("$.items[1].response").value("MAYBE"));
    }

    // --- FR-EVT-05: reminders ---

    @Test
    void addsAReminderAndAnswers201() throws Exception {
        UUID reminderId = UUID.randomUUID();
        when(eventService.addReminder(CURRENT, EVENT, 60)).thenReturn(new ReminderDto(reminderId, EVENT, 60,
                Instant.parse("2027-01-10T17:00:00Z"), null));

        mockMvc.perform(post(EVENT_PATH + "/reminders").with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"offsetMinutes\":60}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.reminderId").value(reminderId.toString()))
                .andExpect(jsonPath("$.offsetMinutes").value(60))
                .andExpect(jsonPath("$.remindAt").value("2027-01-10T17:00:00Z"))
                .andExpect(jsonPath("$.sentAt").doesNotExist());
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "{\"offsetMinutes\":-1}", "{\"offsetMinutes\":43201}",
            "{\"offsetMinutes\":\"soon\"}"})
    void refusesAReminderOffsetThatIsMissingOrOutOfRange(String body) throws Exception {
        mockMvc.perform(post(EVENT_PATH + "/reminders").with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(eventService);
    }

    @Test
    void aReminderOverTheLimitIs409() throws Exception {
        when(eventService.addReminder(CURRENT, EVENT, 30)).thenThrow(new EventException(
                EventException.Reason.CONFLICT, "This event already has 3 reminders, the most allowed"));

        mockMvc.perform(post(EVENT_PATH + "/reminders").with(authentication(USER))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"offsetMinutes\":30}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("This event already has 3 reminders, the most allowed"));
    }

    @Test
    void listsAndDeletesReminders() throws Exception {
        UUID reminderId = UUID.randomUUID();
        when(eventService.listReminders(EVENT, USER_ID)).thenReturn(new EventRemindersResponse(EVENT, List.of(
                new ReminderDto(reminderId, EVENT, 1440, Instant.parse("2027-01-09T18:00:00Z"),
                        Instant.parse("2027-01-09T18:00:05Z")))));

        mockMvc.perform(get(EVENT_PATH + "/reminders").with(authentication(USER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.eventId").value(EVENT.toString()))
                .andExpect(jsonPath("$.items[0].offsetMinutes").value(1440))
                .andExpect(jsonPath("$.items[0].sentAt").value("2027-01-09T18:00:05Z"));

        mockMvc.perform(delete(EVENT_PATH + "/reminders/" + reminderId).with(authentication(USER)))
                .andExpect(status().isNoContent());
        verify(eventService).deleteReminder(EVENT, reminderId, USER_ID);
    }

    @Test
    void answers400ToAnEventIdThatIsNotAUuid() throws Exception {
        mockMvc.perform(get("/api/v1/events/not-a-uuid").with(authentication(USER)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("eventId is not valid"));
        verifyNoInteractions(eventService);
    }

    @Test
    void refusesAnonymousCallers() throws Exception {
        mockMvc.perform(get(GROUP_EVENTS)).andExpect(status().isUnauthorized());
        mockMvc.perform(get(EVENT_PATH)).andExpect(status().isUnauthorized());
        mockMvc.perform(put(EVENT_PATH + "/rsvp").contentType(MediaType.APPLICATION_JSON)
                .content("{\"response\":\"GOING\"}")).andExpect(status().isUnauthorized());
        verifyNoInteractions(eventService);
    }

    private static Authentication login(CurrentUser user) {
        return new UsernamePasswordAuthenticationToken(
                user, null, List.of(new SimpleGrantedAuthority("ROLE_" + user.role())));
    }
}
