package com.circleup.events.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.events.reminders.ReminderDispatcher;
import com.circleup.events.reminders.ReminderScheduler;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

class ReminderSchedulerTest {

    private final ReminderDispatcher dispatcher = mock(ReminderDispatcher.class);
    private final ApplicationContextRunner context = new ApplicationContextRunner()
            .withBean(ReminderDispatcher.class, () -> dispatcher)
            .withUserConfiguration(ReminderScheduler.class);

    @Test
    void sendsAndResyncsAgainAndAgainEvenAfterAFailure() {
        when(dispatcher.sendDueReminders()).thenThrow(new IllegalStateException("redis down")).thenReturn(0);
        when(dispatcher.resync()).thenThrow(new IllegalStateException("database down")).thenReturn(0);

        context.withPropertyValues(
                "circleup.events.reminders.interval=PT0.05S",
                "circleup.events.reminders.resync-interval=PT0.05S"
        ).run(started -> {
            assertThat(started).hasSingleBean(ReminderScheduler.class);
            verify(dispatcher, timeout(5_000).atLeast(3)).sendDueReminders();
            verify(dispatcher, timeout(5_000).atLeast(3)).resync();
        });
    }

    @Test
    void canBeTurnedOff() {
        context.withPropertyValues("circleup.events.reminders.enabled=false")
                .run(started -> assertThat(started).doesNotHaveBean(ReminderScheduler.class));
    }
}
