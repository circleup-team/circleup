package com.circleup.events.events;

import java.util.List;

/**
 * One page of events.
 *
 * @param page  0-based
 * @param total events on every page together
 */
public record EventListResponse(List<EventDto> items, int page, int size, long total) {
}
