package com.circleup.call.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.call.autoend.CallAutoEndScheduler;
import com.circleup.call.autoend.CallAutoEndService;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

class CallAutoEndSchedulerTest {

    private final CallAutoEndService autoEnd = mock(CallAutoEndService.class);
    private final ApplicationContextRunner context = new ApplicationContextRunner()
            .withBean(CallAutoEndService.class, () -> autoEnd)
            .withUserConfiguration(CallAutoEndScheduler.class);

    @Test
    void runsAgainAndAgainAtTheConfiguredIntervalEvenAfterAFailure() {
        when(autoEnd.endDueCalls()).thenThrow(new IllegalStateException("database down")).thenReturn(0);

        context.withPropertyValues("circleup.call.auto-end.interval=PT0.05S").run(started -> {
            assertThat(started).hasSingleBean(CallAutoEndScheduler.class);
            verify(autoEnd, timeout(5_000).atLeast(3)).endDueCalls();
        });
    }

    @Test
    void canBeTurnedOff() {
        context.withPropertyValues("circleup.call.auto-end.enabled=false")
                .run(started -> assertThat(started).doesNotHaveBean(CallAutoEndScheduler.class));
    }
}
