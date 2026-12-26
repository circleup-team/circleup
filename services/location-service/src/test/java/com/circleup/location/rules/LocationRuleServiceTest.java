package com.circleup.location.rules;

import static com.circleup.common.rules.RuleScope.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.transaction.PlatformTransactionManager;
import tools.jackson.databind.json.JsonMapper;

class LocationRuleServiceTest {
    private final UUID actor = UUID.randomUUID();
    private final Clock clock = Clock.fixed(Instant.parse("2026-12-22T10:00:00Z"), ZoneOffset.UTC);
    private final JsonMapper json = JsonMapper.builder().build();
    private final LocationRuleRepository rules = mock(LocationRuleRepository.class);
    private final LocationAuditLogRepository audit = mock(LocationAuditLogRepository.class);
    private final LocationRuleCache cache = mock(LocationRuleCache.class);
    private final LocationRuleService service = new LocationRuleService(rules, audit, cache, json, clock,
            mock(PlatformTransactionManager.class), mock(org.springframework.context.ApplicationEventPublisher.class));
    private final LocationRuleValues defaults = new LocationRuleValues(true, 480, 2);

    @Test
    void fillsMissingGlobalAndInheritsPerField() {
        var seed = new LocationRuleEntity(GLOBAL, "GLOBAL");
        seed.replace(defaults, actor, clock.instant());
        when(rules.findSharedByScope(GLOBAL)).thenReturn(seed);
        assertThat(service.effective(null, " ")).isEqualTo(defaults);
        verify(cache).put(GLOBAL, "GLOBAL", defaults);
        verify(rules, never()).findByScopeAndScopeId(any(), any());
        when(cache.get(GLOBAL, "GLOBAL")).thenReturn(Optional.of(defaults));
        when(cache.get(REGION, "south")).thenReturn(Optional.of(new LocationRuleValues(false, 90, null)));
        when(cache.get(ORG, "team")).thenReturn(Optional.of(new LocationRuleValues(true, null, 4)));
        assertThat(service.effective(null, "south")).isEqualTo(new LocationRuleValues(false, 90, 2));
        assertThat(service.effective(" team ", "south")).isEqualTo(new LocationRuleValues(true, 90, 4));
        assertThat(service.effective("team", null)).isEqualTo(new LocationRuleValues(true, 480, 4));
        assertThat(service.effective("missing", "unknown")).isEqualTo(defaults);
    }

    @Test
    void resolvesRulesForAnyRegionOrOrgTheAuthServiceAccepts() {
        when(cache.get(GLOBAL, "GLOBAL")).thenReturn(Optional.of(defaults));
        when(cache.get(REGION, "Tamil Nadu")).thenReturn(Optional.of(new LocationRuleValues(null, 60, null)));
        for (String org : new String[]{"R&D / Chennai", "global", "தமிழ்"}) {
            when(cache.get(ORG, org)).thenReturn(Optional.of(LocationRuleValues.EMPTY));
            assertThat(service.effective(org, "Tamil Nadu")).isEqualTo(new LocationRuleValues(true, 60, 2));
        }
    }

    @Test
    void savesRuleForRegionNameWithSpace() {
        var global = new LocationRuleEntity(GLOBAL, "GLOBAL");
        global.replace(defaults, actor, clock.instant());
        when(rules.findExclusiveByScope(GLOBAL)).thenReturn(global);
        when(rules.findByScopeAndScopeId(REGION, "Tamil Nadu")).thenReturn(Optional.empty());
        when(rules.saveAndFlush(any())).thenAnswer(call -> call.getArgument(0));
        service.update(actor, "REGION", "Tamil Nadu", new LocationRuleValues(null, 60, null));
        verify(cache).invalidate(REGION, "Tamil Nadu");
    }

    @Test
    void validatesEnabledAndDurationWith422Contract() {
        when(cache.get(GLOBAL, "GLOBAL")).thenReturn(Optional.of(defaults));
        when(cache.get(ORG, "off")).thenReturn(Optional.of(new LocationRuleValues(false, null, null)));
        assertThatThrownBy(() -> service.requireEnabled("off", null)).isInstanceOf(LocationRuleViolation.class);
        service.validateDuration(null, null, 480);
        for (int bad : new int[]{-1, 0, 481}) {
            var violation = catchThrowableOfType(LocationRuleViolation.class,
                    () -> service.validateDuration(null, null, bad));
            assertThat(violation).isNotNull();
            var response = new LocationExceptionHandler().violation(violation, new MockHttpServletRequest());
            assertThat(response.getBody().code()).isEqualTo("INVALID_SHARE_DURATION");
            assertThat(response.getStatusCode().value()).isEqualTo(422);
            assertThat(response.getBody().details().status()).isEqualTo(422);
        }
    }

    @Test
    void rejectsInvalidScopeIdAndPartialGlobalBeforeWriting() {
        for (String id : new String[]{"", " ", "a/b", "GLOBAL", "abc:def", " a", "a ", "x".repeat(129)}) {
            assertThatIllegalArgumentException().isThrownBy(() -> service.update(actor, "ORG", id, defaults));
        }
        assertThatIllegalArgumentException().isThrownBy(() -> service.update(actor, "CITY", "a", defaults));
        assertThatIllegalArgumentException().isThrownBy(() -> service.update(actor, "GLOBAL", "a", defaults));
        assertThatIllegalArgumentException().isThrownBy(() -> service.update(actor, "GLOBAL", "GLOBAL",
                LocationRuleValues.EMPTY));
        assertThatIllegalArgumentException().isThrownBy(() -> service.update(actor, "ORG", "a",
                new LocationRuleValues(null, -2, null)));
        assertThatIllegalArgumentException().isThrownBy(() -> service.update(actor, "REGION", "a",
                new LocationRuleValues(null, null, 0)));
        assertThatIllegalArgumentException().isThrownBy(() -> service.update(actor, "ORG", "team",
                LocationRuleValues.EMPTY));
        verifyNoInteractions(rules, audit, cache);
    }

    @Test
    void writesBeforeAndAfterWithActorThenEvictsOnlyThatScope() {
        var global = new LocationRuleEntity(GLOBAL, "GLOBAL");
        global.replace(defaults, actor, clock.instant());
        when(rules.findExclusiveByScope(GLOBAL)).thenReturn(global);
        when(rules.saveAndFlush(global)).thenReturn(global);
        var updated = new LocationRuleValues(false, 60, 5);
        assertThat(service.update(actor, "global", "GLOBAL", updated).values()).isEqualTo(updated);
        var order = inOrder(rules, audit, cache);
        order.verify(rules).saveAndFlush(global);
        order.verify(audit).saveAndFlush(argThat(entry -> entry.getActorId().equals(actor)
                && entry.getOldValue().equals(json.writeValueAsString(defaults))
                && entry.getNewValue().equals(json.writeValueAsString(updated))
                && entry.getCreatedAt().equals(clock.instant())));
        order.verify(cache).invalidate(GLOBAL, "GLOBAL");
        verifyNoMoreInteractions(cache);
    }

    @Test
    @SuppressWarnings("unchecked")
    void verifiesTtlCacheHitMissIsolationAndCorruptData() {
        var redis = mock(StringRedisTemplate.class);
        ValueOperations<String, String> ops = mock(ValueOperations.class);
        when(redis.opsForValue()).thenReturn(ops);
        var ttl = Duration.ofMinutes(8);
        var real = new LocationRuleCache(redis, json, ttl);
        var values = new LocationRuleValues(false, null, 4);
        String raw = json.writeValueAsString(values);
        when(ops.get("location:rules:ORG:x")).thenReturn(raw, "{");
        real.put(ORG, "x", values);
        verify(ops).set("location:rules:ORG:x", raw, ttl);
        assertThat(real.get(REGION, "x")).isEmpty();
        assertThat(real.get(ORG, "x")).contains(values);
        assertThat(real.get(ORG, "x")).isEmpty();
        real.invalidate(ORG, "x");
        verify(redis).delete("location:rules:ORG:x");
        assertThatIllegalArgumentException().isThrownBy(() -> new LocationRuleCache(redis, json, Duration.ZERO));
    }

    @Test
    void toleratesRedisReadAndFillFailuresButPropagatesInvalidationFailure() {
        var redis = mock(StringRedisTemplate.class);
        var failure = new org.springframework.data.redis.RedisConnectionFailureException("offline");
        when(redis.opsForValue()).thenThrow(failure);
        when(redis.delete("location:rules:GLOBAL:GLOBAL")).thenThrow(failure);
        var real = new LocationRuleCache(redis, json, Duration.ofMinutes(15));
        var seed = new LocationRuleEntity(GLOBAL, "GLOBAL");
        seed.replace(defaults, actor, clock.instant());
        when(rules.findSharedByScope(GLOBAL)).thenReturn(seed);
        var resolver = new LocationRuleService(rules, audit, real, json, clock, mock(PlatformTransactionManager.class), mock(org.springframework.context.ApplicationEventPublisher.class));
        assertThat(resolver.effective(null, null)).isEqualTo(defaults);
        assertThatThrownBy(() -> real.invalidate(GLOBAL, "GLOBAL")).isSameAs(failure);
    }
}
