package com.circleup.group.grpc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRole;
import java.time.Duration;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.data.redis.core.SetOperations;
import org.springframework.data.redis.core.StringRedisTemplate;

class GroupMemberCacheTest {

    private StringRedisTemplate redisTemplate;
    private SetOperations<String, String> setOps;
    private GroupMemberRepository groupMemberRepository;
    private GroupMemberCache cache;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        redisTemplate = mock(StringRedisTemplate.class);
        setOps = mock(SetOperations.class);
        groupMemberRepository = mock(GroupMemberRepository.class);
        when(redisTemplate.opsForSet()).thenReturn(setOps);
        cache = new GroupMemberCache(redisTemplate, groupMemberRepository, Duration.ofMinutes(15));
    }

    @Test
    void isMemberReturnsCachedHitWithoutQueryingDatabase() {
        UUID groupId = UUID.randomUUID();
        UUID memberId = UUID.randomUUID();
        UUID outsiderId = UUID.randomUUID();
        String key = GroupMemberCache.cacheKey(groupId);

        when(setOps.isMember(key, memberId.toString())).thenReturn(true);
        when(setOps.isMember(key, outsiderId.toString())).thenReturn(false);
        when(redisTemplate.hasKey(key)).thenReturn(true);

        assertThat(cache.isMember(groupId, memberId)).isTrue();
        assertThat(cache.isMember(groupId, outsiderId)).isFalse();
        verifyNoInteractions(groupMemberRepository);
    }

    @Test
    void isMemberFallsBackToDatabaseAndWarmsSetOnCacheMiss() {
        UUID groupId = UUID.randomUUID();
        UUID memberA = UUID.randomUUID();
        UUID memberB = UUID.randomUUID();
        String key = GroupMemberCache.cacheKey(groupId);

        when(setOps.isMember(key, memberA.toString())).thenReturn(false);
        when(redisTemplate.hasKey(key)).thenReturn(false);
        when(groupMemberRepository.findByGroupId(groupId)).thenReturn(List.of(
                new GroupMemberEntity(groupId, memberA, GroupRole.OWNER),
                new GroupMemberEntity(groupId, memberB, GroupRole.MEMBER)
        ));

        boolean result = cache.isMember(groupId, memberA);

        assertThat(result).isTrue();
        verify(setOps).add(key, new String[]{memberA.toString(), memberB.toString()});
        verify(redisTemplate).expire(key, Duration.ofMinutes(15));
    }

    @Test
    void getMemberIdsUsesSmembersOnHitAndSaddFromDbOnMiss() {
        UUID groupId = UUID.randomUUID();
        UUID userA = UUID.fromString("00000000-0000-0000-0000-000000000001");
        UUID userB = UUID.fromString("00000000-0000-0000-0000-000000000002");
        String key = GroupMemberCache.cacheKey(groupId);

        // Cache hit
        when(setOps.members(key)).thenReturn(Set.of(userB.toString(), userA.toString()));
        assertThat(cache.getMemberIds(groupId)).containsExactly(userA.toString(), userB.toString());
        verifyNoInteractions(groupMemberRepository);

        // Cache miss
        when(setOps.members(key)).thenReturn(Set.of());
        when(groupMemberRepository.findByGroupId(groupId)).thenReturn(List.of(
                new GroupMemberEntity(groupId, userB, GroupRole.MEMBER),
                new GroupMemberEntity(groupId, userA, GroupRole.OWNER)
        ));

        List<String> loaded = cache.getMemberIds(groupId);
        assertThat(loaded).containsExactly(userA.toString(), userB.toString());
        verify(setOps).add(key, new String[]{userA.toString(), userB.toString()});
        verify(redisTemplate).expire(key, Duration.ofMinutes(15));
    }

    @Test
    void addMemberAndInvalidateUpdateOrDeleteCacheKeySafely() {
        UUID groupId = UUID.randomUUID();
        UUID userId = UUID.randomUUID();
        String key = GroupMemberCache.cacheKey(groupId);

        when(redisTemplate.hasKey(key)).thenReturn(false);
        cache.addMember(groupId, userId);
        verify(setOps, never()).add(anyString(), any(String[].class));

        when(redisTemplate.hasKey(key)).thenReturn(true);
        cache.addMember(groupId, userId);
        verify(setOps).add(key, userId.toString());
        verify(redisTemplate).expire(key, Duration.ofMinutes(15));

        cache.invalidate(groupId);
        verify(redisTemplate).delete(key);
    }

    @Test
    void removeMemberUsesSremWhenWarmAndInvalidatesOnRedisFailure() {
        UUID groupId = UUID.randomUUID();
        UUID userId = UUID.randomUUID();
        String key = GroupMemberCache.cacheKey(groupId);

        when(redisTemplate.hasKey(key)).thenReturn(false);
        cache.removeMember(groupId, userId);
        verify(setOps, never()).remove(anyString(), any());

        when(redisTemplate.hasKey(key)).thenReturn(true);
        cache.removeMember(groupId, userId);
        verify(setOps).remove(key, userId.toString());
        verify(redisTemplate).expire(key, Duration.ofMinutes(15));

        when(setOps.remove(key, userId.toString())).thenThrow(new QueryTimeoutException("timeout"));
        cache.removeMember(groupId, userId);
        verify(redisTemplate).delete(key);
    }

    @Test
    void isMemberAndGetMemberIdsDegradeGracefullyWhenRedisThrows() {
        UUID groupId = UUID.randomUUID();
        UUID userId = UUID.randomUUID();
        String key = GroupMemberCache.cacheKey(groupId);

        when(setOps.isMember(key, userId.toString())).thenThrow(new QueryTimeoutException("timeout"));
        when(groupMemberRepository.existsByGroupIdAndUserId(groupId, userId)).thenReturn(true);
        assertThat(cache.isMember(groupId, userId)).isTrue();

        when(setOps.members(key)).thenThrow(new QueryTimeoutException("timeout"));
        when(groupMemberRepository.findByGroupId(groupId))
                .thenReturn(List.of(new GroupMemberEntity(groupId, userId, GroupRole.OWNER)));
        assertThat(cache.getMemberIds(groupId)).containsExactly(userId.toString());
    }
}
