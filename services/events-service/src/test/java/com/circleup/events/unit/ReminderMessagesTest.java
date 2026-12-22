package com.circleup.events.unit;

import static org.assertj.core.api.Assertions.assertThat;

import com.circleup.events.reminders.ReminderMessages;
import java.time.Instant;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class ReminderMessagesTest {

    private static final Instant STARTS = Instant.parse("2027-01-10T18:00:00Z");

    @ParameterizedTest
    @CsvSource({
            "PT1H,          Picnic starts in 1 hour",
            // A run a few seconds late still says 1 hour.
            "PT59M40S,      Picnic starts in 1 hour",
            "PT45M,         Picnic starts in 45 minutes",
            "PT1M,          Picnic starts in 1 minute",
            "PT2H30M,       Picnic starts in 2 hours 30 minutes",
            "PT24H,         Picnic starts in 1 day",
            "PT49H5M,       Picnic starts in 2 days 1 hour",
            "PT25H1M,       Picnic starts in 1 day 1 hour",
            "PT20S,         Picnic is starting now",
            "PT0S,          Picnic is starting now",
            "-PT3M,         Picnic is starting now",
    })
    void saysHowLongIsLeft(String before, String expected) {
        Instant now = STARTS.minus(java.time.Duration.parse(before.trim()));

        assertThat(ReminderMessages.message("Picnic", STARTS, now)).isEqualTo(expected.trim());
    }
}
