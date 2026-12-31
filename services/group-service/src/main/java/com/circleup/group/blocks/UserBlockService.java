package com.circleup.group.blocks;

import com.circleup.group.friends.DirectContactCache;
import com.circleup.group.friends.FriendStore;
import com.circleup.group.group.GroupMemberResponse;
import com.circleup.group.group.UserProfileLookup;
import java.time.Clock;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Application service managing silent per-user blocks ({@code user_blocks}). Blocking never sends
 * notifications or WebSocket events, and inbound blocks are only queried internally over mTLS gRPC.
 */
@Service
public class UserBlockService {

    private final UserBlockRepository repository;
    private final UserProfileLookup userProfileLookup;
    private final Clock clock;
    private FriendStore friendStore;
    private DirectContactCache contactCache;

    @Autowired
    public UserBlockService(UserBlockRepository repository, UserProfileLookup userProfileLookup) {
        this(repository, userProfileLookup, Clock.systemUTC());
    }

    public UserBlockService(
            UserBlockRepository repository,
            UserProfileLookup userProfileLookup,
            Clock clock
    ) {
        this.repository = Objects.requireNonNull(repository, "repository must not be null");
        this.userProfileLookup = userProfileLookup != null ? userProfileLookup : UserProfileLookup.NOOP;
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
    }

    @Autowired(required = false)
    public void setFriends(FriendStore friendStore, DirectContactCache contactCache) {
        this.friendStore = friendStore;
        this.contactCache = contactCache;
    }

    /**
     * Blocks {@code targetUserId} silently on behalf of {@code actorId}; returns true when newly created. It also
     * ends their friendship and any open friend request between them.
     */
    @Transactional
    public boolean blockUser(UUID actorId, UUID targetUserId) {
        Objects.requireNonNull(actorId, "actorId must not be null");
        Objects.requireNonNull(targetUserId, "targetUserId must not be null");
        if (actorId.equals(targetUserId)) {
            throw new IllegalArgumentException("You cannot block yourself");
        }
        if (friendStore != null) {
            friendStore.separate(actorId, targetUserId);
        }
        UserBlockId id = new UserBlockId(actorId, targetUserId);
        if (repository.existsById(id)) {
            return false;
        }
        repository.save(new UserBlockEntity(actorId, targetUserId, Instant.now(clock)));
        return true;
    }

    /** Removes any block placed by {@code actorId} on {@code targetUserId}. Idempotent. */
    @Transactional
    public void unblockUser(UUID actorId, UUID targetUserId) {
        Objects.requireNonNull(actorId, "actorId must not be null");
        Objects.requireNonNull(targetUserId, "targetUserId must not be null");
        if (actorId.equals(targetUserId)) {
            throw new IllegalArgumentException("You cannot unblock yourself");
        }
        repository.deleteByIdBlockerIdAndIdBlockedId(actorId, targetUserId);
        if (contactCache != null) {
            contactCache.clearPair(actorId, targetUserId);
        }
    }

    public boolean isBlockedBy(UUID actorId, UUID targetUserId) {
        Objects.requireNonNull(actorId, "actorId must not be null");
        Objects.requireNonNull(targetUserId, "targetUserId must not be null");
        if (actorId.equals(targetUserId)) {
            return false;
        }
        return repository.existsByIdBlockerIdAndIdBlockedId(actorId, targetUserId);
    }

    /**
     * Lists users blocked by {@code actorId}. Resolved outside a database transaction so the gRPC
     * profile lookup never holds a connection pool slot.
     */
    public List<BlockedUserResponse> listBlockedUsers(UUID actorId) {
        Objects.requireNonNull(actorId, "actorId must not be null");
        List<UserBlockEntity> blocks = repository.findByIdBlockerIdOrderByCreatedAtDesc(actorId);
        if (blocks.isEmpty()) {
            return List.of();
        }
        List<UUID> targetIds = blocks.stream()
                .map(UserBlockEntity::getBlockedId)
                .distinct()
                .toList();
        Map<UUID, String> names = safeNames(targetIds);
        Map<UUID, String> avatars = safeAvatars(targetIds);
        return blocks.stream()
                .map(entity -> {
                    UUID blockedId = entity.getBlockedId();
                    String name = names.getOrDefault(blockedId, GroupMemberResponse.UNKNOWN_DISPLAY_NAME);
                    if (name == null || name.isBlank()) {
                        name = GroupMemberResponse.UNKNOWN_DISPLAY_NAME;
                    }
                    return new BlockedUserResponse(
                            blockedId,
                            name.trim(),
                            entity.getCreatedAt(),
                            avatars.get(blockedId)
                    );
                })
                .sorted(Comparator.comparing(BlockedUserResponse::blockedAt).reversed()
                        .thenComparing(BlockedUserResponse::displayName, String.CASE_INSENSITIVE_ORDER))
                .toList();
    }

    private Map<UUID, String> safeNames(List<UUID> userIds) {
        try {
            Map<UUID, String> resolved = userProfileLookup.findDisplayNames(userIds);
            return resolved != null ? resolved : Map.of();
        } catch (RuntimeException ex) {
            return Map.of();
        }
    }

    private Map<UUID, String> safeAvatars(List<UUID> userIds) {
        try {
            Map<UUID, String> resolved = userProfileLookup.findAvatarUrls(userIds);
            return resolved != null ? resolved : Map.of();
        } catch (RuntimeException ex) {
            return Map.of();
        }
    }
}
