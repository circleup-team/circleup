package com.circleup.location;

import static org.mockito.Mockito.*;
import static org.springframework.transaction.support.TransactionSynchronization.*;

import com.circleup.location.service.SessionCache;
import com.circleup.location.service.ShareEnded;
import java.time.*;
import java.util.UUID;
import org.junit.jupiter.api.*;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.transaction.support.TransactionSynchronizationManager;

class SessionCacheTest {
    final Instant now = Instant.parse("2026-12-22T10:00:00Z");
    final UUID id = UUID.randomUUID();
    final String key = "location:share:" + id;
    final StringRedisTemplate redis = mock(StringRedisTemplate.class);
    final SessionCache cache = new SessionCache(redis, Clock.fixed(now, ZoneOffset.UTC));

    @BeforeEach void begin() { TransactionSynchronizationManager.initSynchronization(); }
    @AfterEach void clear() { TransactionSynchronizationManager.clearSynchronization(); }

    @Test
    void rollbackCompensatesPreCommitWrite() {
        var expiry = now.plusSeconds(60);
        cache.register(id, expiry);
        verifyNoInteractions(redis);
        var sync = TransactionSynchronizationManager.getSynchronizations().getFirst();
        sync.beforeCommit(false);
        verify(redis).execute(org.mockito.ArgumentMatchers.<RedisScript<String>>argThat(
                script -> script.getScriptAsString().contains("PXAT")),
                eq(java.util.List.of(key)), eq(Long.toString(expiry.toEpochMilli())));
        sync.afterCompletion(STATUS_ROLLED_BACK);
        verify(redis).delete(key);
    }

    @Test
    void neverWritesAtOrAfterExpiry() {
        cache.register(id, now);
        var sync = TransactionSynchronizationManager.getSynchronizations().getFirst();
        sync.beforeCommit(false);
        sync.afterCompletion(STATUS_COMMITTED);
        verifyNoInteractions(redis);
        cache.ended(new ShareEnded(id, UUID.randomUUID(), UUID.randomUUID(), now));
        verify(redis).delete(key);
    }
}
