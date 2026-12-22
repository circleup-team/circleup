package com.circleup.events.events;

import com.circleup.common.security.CurrentUser;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Group events and their RSVPs. APISIX routes {@code /api/v1/groups/{groupId}/events} (GET, POST)
 * and {@code /api/v1/events/**} here.
 */
@RestController
@RequestMapping("/api/v1")
public class EventController {

    private final EventService eventService;

    public EventController(EventService eventService) {
        this.eventService = eventService;
    }

    /** Creates an event, with the caller going, and tells the other members. FR-EVT-01. */
    @PostMapping("/groups/{groupId}/events")
    @ResponseStatus(HttpStatus.CREATED)
    public EventDto createEvent(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @Valid @RequestBody EventRequest request
    ) {
        return eventService.createEvent(user, groupId, request);
    }

    /** The group's events that have not ended ({@code when=upcoming}) or that have ({@code when=past}). */
    @GetMapping("/groups/{groupId}/events")
    public EventListResponse listGroupEvents(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @RequestParam(defaultValue = "upcoming") String when,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size
    ) {
        return eventService.listGroupEvents(groupId, user.userId(), when, page, size);
    }

    /** The caller's upcoming events in every group, those they are going to or might go to. */
    @GetMapping("/events/me/upcoming")
    public EventListResponse listMyUpcomingEvents(
            @AuthenticationPrincipal CurrentUser user,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size
    ) {
        return eventService.listMyUpcomingEvents(user.userId(), page, size);
    }

    @GetMapping("/events/{eventId}")
    public EventDto getEvent(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID eventId) {
        return eventService.getEvent(eventId, user.userId());
    }

    /** Replaces the details of an event that has not started. FR-EVT-02. */
    @PutMapping("/events/{eventId}")
    public EventDto updateEvent(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID eventId,
            @Valid @RequestBody EventRequest request
    ) {
        return eventService.updateEvent(eventId, user.userId(), request);
    }

    /** Cancels an event; it stays listed as cancelled. FR-EVT-03. */
    @PostMapping("/events/{eventId}/cancel")
    public EventDto cancelEvent(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID eventId) {
        return eventService.cancelEvent(eventId, user.userId());
    }

    @DeleteMapping("/events/{eventId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteEvent(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID eventId) {
        eventService.deleteEvent(eventId, user.userId());
    }

    /** Answers GOING, MAYBE or NOT_GOING, replacing an earlier answer. FR-EVT-04. */
    @PutMapping("/events/{eventId}/rsvp")
    public EventDto answer(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID eventId,
            @Valid @RequestBody RsvpRequest request
    ) {
        return eventService.answer(eventId, user.userId(), request.response());
    }

    @DeleteMapping("/events/{eventId}/rsvp")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void withdrawAnswer(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID eventId) {
        eventService.withdrawAnswer(eventId, user.userId());
    }

    /** Who answered and how, with the counts. FR-EVT-07. */
    @GetMapping("/events/{eventId}/rsvps")
    public EventRsvpsResponse listAnswers(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID eventId) {
        return eventService.listAnswers(eventId, user.userId());
    }
}
