package com.circleup.location.service;

import java.util.List;
import java.util.UUID;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

@Component
public class PositionStream {
    public enum Kind { POSITION, SHARE_ENDED }
    public record Event(Kind type, UUID shareId, UUID groupId, UUID userId, Double lat, Double lng) {
        @Override public String toString() { return "Event[" + type + "]"; }
    }

    private static final DefaultRedisScript<Long> UPDATE = new DefaultRedisScript<>("""
            local remaining = redis.call('PTTL', KEYS[1])
            if remaining <= 0 then return -1 end
            if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
            local ttl = redis.call('PTTL', KEYS[3])
            redis.call('GEOADD', KEYS[3], ARGV[1], ARGV[2], ARGV[3])
            if ttl < remaining then redis.call('PEXPIRE', KEYS[3], remaining) end
            redis.call('SET', KEYS[2], '1', 'EX', ARGV[4])
            redis.call('PUBLISH', KEYS[4], ARGV[5])
            return 1
            """, Long.class);
    private static final DefaultRedisScript<Long> END = new DefaultRedisScript<>("""
            redis.call('DEL', KEYS[1])
            redis.call('ZREM', KEYS[2], ARGV[1])
            return redis.call('PUBLISH', KEYS[3], ARGV[2])
            """, Long.class);

    private final StringRedisTemplate redis;
    private final ObjectMapper json;

    public PositionStream(StringRedisTemplate redis, ObjectMapper json) {
        this.redis = redis;
        this.json = json;
    }

    public boolean accept(UUID id, UUID group, UUID user, double lat, double lng, int seconds) {
        Long result;
        try {
            var event = new Event(Kind.POSITION, id, group, user, lat, lng);
            result = redis.execute(UPDATE, List.of("location:share:" + id, "location:rate:" + user,
                    "location:pos:" + group, "location:group:" + group),
                    Double.toString(lng), Double.toString(lat), id.toString(),
                    Integer.toString(seconds), json.writeValueAsString(event));
        } catch (RuntimeException failure) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        if (result == null || result < 0) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        return result == 1;
    }

    @TransactionalEventListener
    public void ended(ShareEnded end) {
        try {
            var event = new Event(Kind.SHARE_ENDED, end.shareId(), end.groupId(), end.userId(), null, null);
            redis.execute(END, List.of("location:share:" + end.shareId(), "location:pos:" + end.groupId(),
                    "location:group:" + end.groupId()), end.shareId().toString(), json.writeValueAsString(event));
        } catch (RuntimeException failure) {
            org.slf4j.LoggerFactory.getLogger(PositionStream.class).warn("Location cleanup unavailable after commit");
        }
    }
}
