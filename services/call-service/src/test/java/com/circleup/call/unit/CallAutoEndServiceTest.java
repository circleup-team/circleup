package com.circleup.call.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.call.autoend.CallAutoEndProperties;
import com.circleup.call.autoend.CallAutoEndService;
import com.circleup.call.calls.CallEndAnnouncer;
import com.circleup.call.calls.CallEndReason;
import com.circleup.call.calls.CallEntity;
import com.circleup.call.calls.CallRepository;
import com.circleup.call.calls.CallStateStore;
import com.circleup.call.calls.CallType;
import com.circleup.call.rules.CallRuleService;
import com.circleup.call.rules.EffectiveCallRules;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

class CallAutoEndServiceTest {

    private static final Instant NOW = Instant.parse("2026-12-21T12:00:00Z");
    private static final UUID NIL = new UUID(0, 0);

    private final CallRepository calls = mock(CallRepository.class);
    private final CallStateStore store = mock(CallStateStore.class);
    private final CallRuleService ruleService = mock(CallRuleService.class);
    private final CallEndAnnouncer announcer = mock(CallEndAnnouncer.class);

    private CallAutoEndService autoEnd;

    @BeforeEach
    void setUp() {
        autoEnd = service(new CallAutoEndProperties(true, Duration.ofSeconds(30), Duration.ofMinutes(1), 200));
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveCallRules(true, 8, 60, true));
        when(store.endAutomatically(any(), any(), any())).thenAnswer(invocation -> {
            CallEntity call = new CallEntity(UUID.randomUUID(), "room", CallType.AUDIO, UUID.randomUUID(), "IN-KL",
                    null, null, NOW);
            call.end(NOW, invocation.getArgument(1), null);
            return new CallStateStore.Outcome(call, true, true);
        });
    }

    @Test
    void looksOnlyAtCallsOldEnoughToBeDue() {
        when(calls.findOpenStartedBy(any(), any(), any(), anyInt())).thenReturn(List.of());

        assertThat(autoEnd.endDueCalls()).isZero();

        verify(calls).findOpenStartedBy(NOW.minus(Duration.ofMinutes(1)), Instant.EPOCH, NIL, 200);
        verifyNoInteractions(store, announcer);
    }

    @Test
    void aShortRingTimeoutLooksAtYoungerCalls() {
        autoEnd = service(new CallAutoEndProperties(true, Duration.ofSeconds(5), Duration.ofSeconds(20), 200));
        when(calls.findOpenStartedBy(any(), any(), any(), anyInt())).thenReturn(List.of());

        autoEnd.endDueCalls();

        verify(calls).findOpenStartedBy(NOW.minusSeconds(20), Instant.EPOCH, NIL, 200);
    }

    @Test
    @Tag("TC-CALL-08")
    void beforeRingTimeoutTheCallKeepsRinging() {
        CallEntity ringing = call(NOW.minusSeconds(59));
        when(calls.findOpenStartedBy(any(), any(), any(), anyInt())).thenReturn(List.of(ringing));

        assertThat(autoEnd.endDueCalls()).isZero();
        verify(store, never()).endAutomatically(any(), any(), any());
    }

    @Test
    @Tag("TC-CALL-08")
    void endsARingThatNobodyAnswered() {
        CallEntity ringing = call(NOW.minusSeconds(60));
        when(calls.findOpenStartedBy(any(), any(), any(), anyInt())).thenReturn(List.of(ringing));

        assertThat(autoEnd.endDueCalls()).isOne();

        verify(store).endAutomatically(ringing.getId(), CallEndReason.NO_ANSWER, NOW);
        verify(announcer).callEnded(any(), eq(null));
    }

    @Test
    @Tag("TC-CALL-08")
    void anAnsweredCallRunsUntilItsMaxDuration() {
        CallEntity active = call(NOW.minus(Duration.ofMinutes(59)));
        active.answer();
        when(calls.findOpenStartedBy(any(), any(), any(), anyInt())).thenReturn(List.of(active));

        assertThat(autoEnd.endDueCalls()).isZero();
        verify(store, never()).endAutomatically(any(), any(), any());

        CallEntity tooLong = call(NOW.minus(Duration.ofMinutes(60)));
        tooLong.answer();
        when(calls.findOpenStartedBy(any(), any(), any(), anyInt())).thenReturn(List.of(tooLong));

        assertThat(autoEnd.endDueCalls()).isOne();
        verify(store).endAutomatically(tooLong.getId(), CallEndReason.MAX_DURATION, NOW);
    }

    @Test
    void theMaxDurationIsTheOneOfTheOrgAndRegionTheCallWasStartedIn() {
        when(ruleService.getEffectiveRules("org-2", "IN-TN")).thenReturn(new EffectiveCallRules(true, 8, 5, true));
        CallEntity kerala = call(NOW.minus(Duration.ofMinutes(10)));
        kerala.answer();
        CallEntity tamilNadu = new CallEntity(UUID.randomUUID(), "room-tn", CallType.VIDEO, UUID.randomUUID(),
                "IN-TN", "org-2", null, NOW.minus(Duration.ofMinutes(5)));
        ReflectionTestUtils.setField(tamilNadu, "id", UUID.randomUUID());
        tamilNadu.answer();
        CallEntity tamilNadu2 = new CallEntity(UUID.randomUUID(), "room-tn2", CallType.VIDEO, UUID.randomUUID(),
                "IN-TN", "org-2", null, NOW.minus(Duration.ofMinutes(6)));
        ReflectionTestUtils.setField(tamilNadu2, "id", UUID.randomUUID());
        tamilNadu2.answer();
        when(calls.findOpenStartedBy(any(), any(), any(), anyInt())).thenReturn(List.of(kerala, tamilNadu, tamilNadu2));

        assertThat(autoEnd.endDueCalls()).isEqualTo(2);

        verify(store, never()).endAutomatically(eq(kerala.getId()), any(), any());
        verify(store).endAutomatically(tamilNadu.getId(), CallEndReason.MAX_DURATION, NOW);
        verify(store).endAutomatically(tamilNadu2.getId(), CallEndReason.MAX_DURATION, NOW);
        verify(ruleService, times(1)).getEffectiveRules("org-2", "IN-TN");
    }

    @Test
    void aCallSomeoneElseEndedFirstIsNotAnnouncedAgain() {
        CallEntity ringing = call(NOW.minus(Duration.ofMinutes(2)));
        when(calls.findOpenStartedBy(any(), any(), any(), anyInt())).thenReturn(List.of(ringing));
        when(store.endAutomatically(any(), any(), any())).thenReturn(new CallStateStore.Outcome(ringing, false, false));

        assertThat(autoEnd.endDueCalls()).isZero();

        verifyNoInteractions(announcer);
    }

    @Test
    void oneCallThatFailsDoesNotStopTheOthers() {
        CallEntity broken = call(NOW.minus(Duration.ofMinutes(3)));
        CallEntity fine = call(NOW.minus(Duration.ofMinutes(2)));
        when(calls.findOpenStartedBy(any(), any(), any(), anyInt())).thenReturn(List.of(broken, fine));
        when(store.endAutomatically(eq(broken.getId()), any(), any())).thenThrow(new IllegalStateException("db"));

        assertThat(autoEnd.endDueCalls()).isOne();

        verify(store).endAutomatically(fine.getId(), CallEndReason.NO_ANSWER, NOW);
    }

    @Test
    void readsPageAfterPageUntilOneIsNotFull() {
        autoEnd = service(new CallAutoEndProperties(true, Duration.ofSeconds(30), Duration.ofMinutes(1), 2));
        CallEntity first = call(NOW.minus(Duration.ofMinutes(5)));
        CallEntity second = call(NOW.minus(Duration.ofMinutes(4)));
        CallEntity third = call(NOW.minus(Duration.ofMinutes(3)));
        Instant startedBy = NOW.minus(Duration.ofMinutes(1));
        when(calls.findOpenStartedBy(startedBy, Instant.EPOCH, NIL, 2)).thenReturn(List.of(first, second));
        when(calls.findOpenStartedBy(startedBy, second.getStartedAt(), second.getId(), 2)).thenReturn(List.of(third));

        assertThat(autoEnd.endDueCalls()).isEqualTo(3);
    }

    @Test
    void propertiesHaveDefaultsAndRefuseNonsense() {
        CallAutoEndProperties defaults = new CallAutoEndProperties(null, null, null, null);
        assertThat(defaults.enabled()).isTrue();
        assertThat(defaults.interval()).isEqualTo(Duration.ofSeconds(30));
        assertThat(defaults.ringTimeout()).isEqualTo(Duration.ofMinutes(1));
        assertThat(defaults.batchSize()).isEqualTo(200);

        assertThatThrownBy(() -> new CallAutoEndProperties(true, Duration.ZERO, null, null))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new CallAutoEndProperties(true, null, Duration.ofSeconds(-1), null))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new CallAutoEndProperties(true, null, null, 0))
                .isInstanceOf(IllegalArgumentException.class);
    }

    private CallAutoEndService service(CallAutoEndProperties properties) {
        return new CallAutoEndService(calls, store, ruleService, announcer, properties, Clock.fixed(NOW, ZoneOffset.UTC));
    }

    private static CallEntity call(Instant startedAt) {
        CallEntity call = new CallEntity(UUID.randomUUID(), "call-" + UUID.randomUUID(), CallType.AUDIO,
                UUID.randomUUID(), "IN-KL", "org-1", null, startedAt);
        ReflectionTestUtils.setField(call, "id", UUID.randomUUID());
        return call;
    }
}
