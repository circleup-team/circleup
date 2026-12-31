package com.circleup.group.permissions;

import java.time.Duration;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

/**
 * Redis string cache for per-group permissions under {@code circleup:group:<groupId>:permissions}.
 */
@Component
public class GroupPermissionsCache {

    public static final String KEY_PREFIX = "circleup:group:";
    public static final String KEY_SUFFIX = ":permissions";
    public static final Duration DEFAULT_TTL = Duration.ofMinutes(15);

    private static final int FIELD_COUNT = 10;
    private static final Logger log = LoggerFactory.getLogger(GroupPermissionsCache.class);

    private final StringRedisTemplate redisTemplate;
    private final Duration ttl;

    @Autowired
    public GroupPermissionsCache(
            StringRedisTemplate redisTemplate,
            @Value("${circleup.group.permissions-cache-ttl:PT15M}") Duration ttl
    ) {
        this.redisTemplate = Objects.requireNonNull(redisTemplate, "redisTemplate must not be null");
        this.ttl = Objects.requireNonNull(ttl, "ttl must not be null");
        if (ttl.isZero() || ttl.isNegative()) {
            throw new IllegalArgumentException("ttl must be positive");
        }
    }

    public GroupPermissionsCache(StringRedisTemplate redisTemplate) {
        this(redisTemplate, DEFAULT_TTL);
    }

    public static String cacheKey(UUID groupId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        return KEY_PREFIX + groupId + KEY_SUFFIX;
    }

    public Optional<GroupPermissionsDto> get(UUID groupId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        String key = cacheKey(groupId);
        try {
            String raw = redisTemplate.opsForValue().get(key);
            if (raw == null || raw.isBlank()) {
                return Optional.empty();
            }
            return deserialize(groupId, raw);
        } catch (DataAccessException ex) {
            log.warn("Redis error reading permissions for groupId={}; falling back to DB", groupId, ex);
            return Optional.empty();
        }
    }

    public void put(GroupPermissionsDto dto) {
        Objects.requireNonNull(dto, "dto must not be null");
        try {
            redisTemplate.opsForValue().set(cacheKey(dto.groupId()), serialize(dto), ttl);
        } catch (DataAccessException ex) {
            log.warn("Redis error caching permissions for groupId={}", dto.groupId(), ex);
        }
    }

    public void invalidate(UUID groupId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        try {
            redisTemplate.delete(cacheKey(groupId));
        } catch (DataAccessException ex) {
            log.warn("Redis error invalidating permissions for groupId={}", groupId, ex);
        }
    }

    static String serialize(GroupPermissionsDto dto) {
        return String.join(
                "|",
                dto.sendMessagesMode().name(),
                dto.editInfoMode().name(),
                dto.inviteMembersMode().name(),
                Boolean.toString(dto.approveNewMembers()),
                Boolean.toString(dto.allowMemberMedia()),
                Boolean.toString(dto.allowMemberFiles()),
                Boolean.toString(dto.allowMemberVoice()),
                Boolean.toString(dto.allowMemberPolls()),
                Boolean.toString(dto.allowMemberPins()),
                Integer.toString(dto.slowModeSeconds())
        );
    }

    private static Optional<GroupPermissionsDto> deserialize(UUID groupId, String raw) {
        String[] parts = raw.split("\\|", -1);
        if (parts.length != FIELD_COUNT) {
            return Optional.empty();
        }
        try {
            int slowMode = Integer.parseInt(parts[9]);
            if (!GroupPermissionsDto.ALLOWED_SLOW_MODE_SECONDS.contains(slowMode)) {
                return Optional.empty();
            }
            return Optional.of(new GroupPermissionsDto(
                    groupId,
                    GroupAccessMode.valueOf(parts[0]),
                    GroupAccessMode.valueOf(parts[1]),
                    GroupAccessMode.valueOf(parts[2]),
                    Boolean.parseBoolean(parts[3]),
                    Boolean.parseBoolean(parts[4]),
                    Boolean.parseBoolean(parts[5]),
                    Boolean.parseBoolean(parts[6]),
                    Boolean.parseBoolean(parts[7]),
                    Boolean.parseBoolean(parts[8]),
                    slowMode
            ));
        } catch (IllegalArgumentException ex) {
            return Optional.empty();
        }
    }
}
