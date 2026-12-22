package com.circleup.events.reminders;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/**
 * The text of a reminder. It says how long is left when it is sent rather than repeating the
 * reminder's offset, so a reminder that goes out late, or after the event moved, is still right.
 * The start time itself travels in the notification's data, for the app to show in the member's
 * own time zone.
 */
public final class ReminderMessages {

    public static final String TITLE = "Event reminder";

    private ReminderMessages() {
    }

    /** For example "Movie night starts in 1 hour" or "Movie night is starting now". */
    public static String message(String eventTitle, Instant startsAt, Instant now) {
        long minutes = Math.round(Duration.between(now, startsAt).toSeconds() / 60.0);
        if (minutes <= 0) {
            return eventTitle + " is starting now";
        }
        return eventTitle + " starts in " + describe(minutes);
    }

    /** At most the two largest units: "1 day 2 hours", "3 hours 15 minutes", "45 minutes". */
    static String describe(long minutes) {
        long days = minutes / (24 * 60);
        long hours = minutes / 60 % 24;
        long mins = minutes % 60;
        List<String> parts = new ArrayList<>(3);
        addPart(parts, days, "day");
        addPart(parts, hours, "hour");
        addPart(parts, mins, "minute");
        return String.join(" ", parts.subList(0, Math.min(2, parts.size())));
    }

    private static void addPart(List<String> parts, long amount, String unit) {
        if (amount > 0) {
            parts.add(amount + " " + unit + (amount == 1 ? "" : "s"));
        }
    }
}
