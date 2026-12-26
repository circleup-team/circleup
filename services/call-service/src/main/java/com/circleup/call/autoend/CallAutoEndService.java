package com.circleup.call.autoend;

import com.circleup.call.calls.CallEndAnnouncer;
import com.circleup.call.calls.CallEndReason;
import com.circleup.call.calls.CallEntity;
import com.circleup.call.calls.CallRepository;
import com.circleup.call.calls.CallStateStore;
import com.circleup.call.calls.CallStatus;
import com.circleup.call.rules.CallRuleService;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Service;

/**
 * Ends calls that nobody ends themselves:
 *
 * <ul>
 *   <li>{@link CallEndReason#NO_ANSWER}: still ringing after {@code ring-timeout}, so nobody but
 *       the caller has joined. Ringing again starts the time anew.</li>
 *   <li>{@link CallEndReason#MAX_DURATION}: open for the max duration (R-CALL-3) of the org and
 *       region it was started in, as the rules are now: lowering the rule also ends calls that
 *       are already longer.</li>
 * </ul>
 *
 * <p>Each call is ended in its own transaction with its row locked, as a user's end would be, so
 * running the job on several instances at once ends each call once and announces it once.
 * {@link CallEndAnnouncer} then closes the LiveKit room and tells the group.
 */
@Service
@EnableConfigurationProperties(CallAutoEndProperties.class)
public class CallAutoEndService {

    /** The smallest max duration a rule can set (chk_rules_max_duration). */
    static final Duration MIN_MAX_DURATION = Duration.ofMinutes(1);

    private static final UUID NIL = new UUID(0, 0);
    private static final Logger log = LoggerFactory.getLogger(CallAutoEndService.class);

    private final CallRepository calls;
    private final CallStateStore store;
    private final CallRuleService ruleService;
    private final CallEndAnnouncer endAnnouncer;
    private final CallAutoEndProperties properties;
    private final Clock clock;

    @Autowired
    public CallAutoEndService(
            CallRepository calls,
            CallStateStore store,
            CallRuleService ruleService,
            CallEndAnnouncer endAnnouncer,
            CallAutoEndProperties properties
    ) {
        this(calls, store, ruleService, endAnnouncer, properties, Clock.systemUTC());
    }

    public CallAutoEndService(
            CallRepository calls,
            CallStateStore store,
            CallRuleService ruleService,
            CallEndAnnouncer endAnnouncer,
            CallAutoEndProperties properties,
            Clock clock
    ) {
        this.calls = calls;
        this.store = store;
        this.ruleService = ruleService;
        this.endAnnouncer = endAnnouncer;
        this.properties = properties;
        this.clock = clock;
    }

    /**
     * Ends every call that is due now. A call that cannot be ended (its rules or row cannot be
     * read) is logged and left for the next run; the others are still ended.
     *
     * @return how many calls this run ended
     */
    public int endDueCalls() {
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        // No call younger than this can be due, whatever its rules.
        Duration youngestDue = properties.ringTimeout().compareTo(MIN_MAX_DURATION) < 0
                ? properties.ringTimeout()
                : MIN_MAX_DURATION;
        Instant startedBy = now.minus(youngestDue);
        Map<RulesKey, Duration> maxDurations = new HashMap<>();

        int ended = 0;
        Instant afterStartedAt = Instant.EPOCH;
        UUID afterId = NIL;
        List<CallEntity> page;
        do {
            page = calls.findOpenStartedBy(startedBy, afterStartedAt, afterId, properties.batchSize());
            for (CallEntity call : page) {
                if (endIfDue(call, now, maxDurations)) {
                    ended++;
                }
            }
            if (!page.isEmpty()) {
                afterStartedAt = page.getLast().getStartedAt();
                afterId = page.getLast().getId();
            }
        } while (page.size() == properties.batchSize());

        if (ended > 0) {
            log.info("Auto-end ended {} call(s)", ended);
        }
        return ended;
    }

    private boolean endIfDue(CallEntity call, Instant now, Map<RulesKey, Duration> maxDurations) {
        try {
            CallEndReason reason = dueReason(call, now, maxDurations);
            if (reason == null) {
                return false;
            }
            CallStateStore.Outcome outcome = store.endAutomatically(call.getId(), reason, now);
            if (!outcome.ended()) {
                return false;
            }
            log.info("Call {} ({}) ended automatically: {}",
                    call.getId(),
                    call.isDirect() ? "direct " + call.getTargetUserId() : "group " + call.getGroupId(),
                    reason);
            endAnnouncer.callEnded(outcome.call(), null);
            return true;
        } catch (RuntimeException ex) {
            log.error("Could not auto-end call {}; trying again next run", call.getId(), ex);
            return false;
        }
    }

    private CallEndReason dueReason(CallEntity call, Instant now, Map<RulesKey, Duration> maxDurations) {
        if (call.getStatus() == CallStatus.RINGING
                && !call.getRungAt().plus(properties.ringTimeout()).isAfter(now)) {
            return CallEndReason.NO_ANSWER;
        }
        Duration maxDuration = maxDurations.computeIfAbsent(new RulesKey(call.getOrgId(), call.getRegion()),
                key -> Duration.ofMinutes(ruleService.getEffectiveRules(key.orgId(), key.region())
                        .maxDurationMinutes()));
        if (!call.getStartedAt().plus(maxDuration).isAfter(now)) {
            return CallEndReason.MAX_DURATION;
        }
        return null;
    }

    /** The rules of a call depend only on where it was started; looked up once per run. */
    private record RulesKey(String orgId, String region) {
        RulesKey {
            Objects.requireNonNull(region, "region must not be null");
        }
    }
}
