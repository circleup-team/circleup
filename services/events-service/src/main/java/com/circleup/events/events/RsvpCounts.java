package com.circleup.events.events;

/**
 * How many members gave each answer to an event (FR-EVT-07).
 */
public record RsvpCounts(long going, long maybe, long notGoing) {

    public static final RsvpCounts NONE = new RsvpCounts(0, 0, 0);

    /** These counts with {@code count} more of {@code response}. */
    public RsvpCounts plus(RsvpResponse response, long count) {
        return switch (response) {
            case GOING -> new RsvpCounts(going + count, maybe, notGoing);
            case MAYBE -> new RsvpCounts(going, maybe + count, notGoing);
            case NOT_GOING -> new RsvpCounts(going, maybe, notGoing + count);
        };
    }
}
