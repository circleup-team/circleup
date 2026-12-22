package com.circleup.location.service;

import java.time.Clock;
import java.time.Instant;
import java.util.UUID;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** An opaque hint only. Always authorize against PostgreSQL and Group. */
@Component
public class SessionCache {
    private final StringRedisTemplate redis;
    private final Clock clock;

    public SessionCache(StringRedisTemplate redis, Clock clock) {
        this.redis = redis;
        this.clock = clock;
    }

    // Write before unlocking the new row. A delayed post-commit SET could undo a stop.
    public void register(UUID id, Instant expiry) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void beforeCommit(boolean readOnly) {
                if (clock.instant().isBefore(expiry)) {
                    redis.execute(new DefaultRedisScript<>(
                            "return redis.call('SET',KEYS[1],'1','PXAT',ARGV[1])", String.class),
                            java.util.List.of("location:share:" + id), Long.toString(expiry.toEpochMilli()));
                }
            }
            @Override public void afterCompletion(int status) {
                if (status != STATUS_COMMITTED) remove(id);
            }
        });
    }

    @TransactionalEventListener
    public void ended(ShareEnded event) { remove(event.shareId()); }

    private void remove(UUID id) {
        try {
            redis.delete("location:share:" + id);
        } catch (RuntimeException unavailable) {
            LoggerFactory.getLogger(SessionCache.class).warn("Session hint deletion failed, awaiting absolute expiry");
        }
    }
}
