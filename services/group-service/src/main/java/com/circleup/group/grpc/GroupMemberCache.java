package com.circleup.group.grpc;

import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import java.time.Duration;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

/**
 * Redis Set cache ({@code SADD}/{@code SISMEMBER}/{@code SMEMBERS}/{@code DEL}) for group
 * memberships with database fallback on cache miss or Redis failure.
 */
@Component
public class GroupMemberCache {

    public static final String KEY_PREFIX = "circleup:group:";
    public static final String KEY_SUFFIX = ":members";
    public static final Duration DEFAULT_TTL = Duration.ofMinutes(15);

    private static final Logger log = LoggerFactory.getLogger(GroupMemberCache.class);

    private final StringRedisTemplate redisTemplate;
    private final GroupMemberRepository groupMemberRepository;
    private final Duration ttl;

    @Autowired
    public GroupMemberCache(
            StringRedisTemplate redisTemplate,
            GroupMemberRepository groupMemberRepository,
            @Value("${circleup.group.member-cache-ttl:PT15M}") Duration ttl
    ) {
        this.redisTemplate = Objects.requireNonNull(redisTemplate, "redisTemplate must not be null");
        this.groupMemberRepository = Objects.requireNonNull(
                groupMemberRepository,
                "groupMemberRepository must not be null"
        );
        this.ttl = Objects.requireNonNull(ttl, "ttl must not be null");
        if (ttl.isZero() || ttl.isNegative()) {
            throw new IllegalArgumentException("ttl must be positive");
        }
    }

    public GroupMemberCache(
            StringRedisTemplate redisTemplate,
            GroupMemberRepository groupMemberRepository
    ) {
        this(redisTemplate, groupMemberRepository, DEFAULT_TTL);
    }

    public static String cacheKey(UUID groupId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        return KEY_PREFIX + groupId + KEY_SUFFIX;
    }

    /**
     * Checks whether {@code userId} belongs to {@code groupId}, using Redis {@code SISMEMBER} on a
     * warm cache and falling back to PostgreSQL on cache miss (warming the full set via {@code SADD}).
     */
    public boolean isMember(UUID groupId, UUID userId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(userId, "userId must not be null");

        String key = cacheKey(groupId);
        String userIdStr = userId.toString();
        try {
            if (Boolean.TRUE.equals(redisTemplate.opsForSet().isMember(key, userIdStr))) {
                return true;
            }
            if (Boolean.TRUE.equals(redisTemplate.hasKey(key))) {
                return false;
            }
        } catch (DataAccessException ex) {
            log.warn("Redis error during SISMEMBER for groupId={}; falling back to DB", groupId, ex);
            return groupMemberRepository.existsByGroupIdAndUserId(groupId, userId);
        }

        List<GroupMemberEntity> dbMembers = groupMemberRepository.findByGroupId(groupId);
        if (dbMembers.isEmpty()) {
            return false;
        }
        warmSet(key, groupId, dbMembers.stream().map(m -> m.getUserId().toString()).toList());
        return dbMembers.stream().anyMatch(m -> m.getUserId().equals(userId));
    }

    /**
     * Returns all member UUID strings for {@code groupId}, reading {@code SMEMBERS} on cache hit
     * and warming Redis via {@code SADD} from PostgreSQL on cache miss.
     */
    public List<String> getMemberIds(UUID groupId) {
        Objects.requireNonNull(groupId, "groupId must not be null");

        String key = cacheKey(groupId);
        try {
            Set<String> cached = redisTemplate.opsForSet().members(key);
            if (cached != null && !cached.isEmpty()) {
                return cached.stream().sorted().toList();
            }
        } catch (DataAccessException ex) {
            log.warn("Redis error during SMEMBERS for groupId={}; falling back to DB", groupId, ex);
            return groupMemberRepository.findByGroupId(groupId).stream()
                    .map(m -> m.getUserId().toString())
                    .sorted()
                    .toList();
        }

        List<GroupMemberEntity> dbMembers = groupMemberRepository.findByGroupId(groupId);
        if (dbMembers.isEmpty()) {
            return List.of();
        }
        List<String> memberIds = dbMembers.stream()
                .map(m -> m.getUserId().toString())
                .sorted()
                .toList();
        warmSet(key, groupId, memberIds);
        return memberIds;
    }

    /**
     * Adds a member to the Redis Set via {@code SADD} when the group cache key is already warm.
     */
    public void addMember(UUID groupId, UUID userId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(userId, "userId must not be null");

        String key = cacheKey(groupId);
        try {
            if (Boolean.TRUE.equals(redisTemplate.hasKey(key))) {
                redisTemplate.opsForSet().add(key, userId.toString());
                redisTemplate.expire(key, ttl);
            }
        } catch (DataAccessException ex) {
            log.warn("Failed to SADD member={} to cache for groupId={}", userId, groupId, ex);
        }
    }

    /**
     * Removes a member from the Redis Set via {@code SREM} when the group cache key is warm.
     */
    public void removeMember(UUID groupId, UUID userId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(userId, "userId must not be null");

        String key = cacheKey(groupId);
        try {
            if (Boolean.TRUE.equals(redisTemplate.hasKey(key))) {
                redisTemplate.opsForSet().remove(key, userId.toString());
                redisTemplate.expire(key, ttl);
            }
        } catch (DataAccessException ex) {
            log.warn("Failed to SREM member={} from cache for groupId={}; invalidating key", userId, groupId, ex);
            invalidate(groupId);
        }
    }

    /**
     * Evicts the cached membership set for {@code groupId} using {@code DEL}.
     */
    public void invalidate(UUID groupId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        try {
            redisTemplate.delete(cacheKey(groupId));
        } catch (DataAccessException ex) {
            log.warn("Failed to DEL member cache for groupId={}", groupId, ex);
        }
    }

    private void warmSet(String key, UUID groupId, List<String> memberIds) {
        if (memberIds.isEmpty()) {
            return;
        }
        try {
            redisTemplate.opsForSet().add(key, memberIds.toArray(String[]::new));
            redisTemplate.expire(key, ttl);
        } catch (DataAccessException ex) {
            log.warn("Failed to SADD warm member cache for groupId={}", groupId, ex);
        }
    }
}
