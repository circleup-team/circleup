package com.circleup.group.friends;

import com.circleup.group.blocks.UserBlockRepository;
import com.circleup.group.group.GroupMemberRepository;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Decides who may message or call whom directly. A block of either side always refuses; after that it is up to
 * the privacy setting of the person contacted.
 */
@Service
public class DirectContactService {

    private final FriendStore store;
    private final UserBlockRepository blocks;
    private final GroupMemberRepository members;
    private final DirectContactCache cache;
    private final boolean friendsEnabled;
    private final boolean blocksEnabled;

    public DirectContactService(
            FriendStore store,
            UserBlockRepository blocks,
            GroupMemberRepository members,
            DirectContactCache cache,
            @Value("${FEATURE_FRIENDS:true}") boolean friendsEnabled,
            @Value("${FEATURE_USER_BLOCKS:true}") boolean blocksEnabled
    ) {
        this.store = store;
        this.blocks = blocks;
        this.members = members;
        this.cache = cache;
        this.friendsEnabled = friendsEnabled;
        this.blocksEnabled = blocksEnabled;
    }

    /** @param blocked one of the two blocked the other, which is why it is refused */
    public record Decision(boolean allowed, boolean blocked) {
    }

    public boolean areFriends(UUID one, UUID other) {
        return friendsEnabled && !one.equals(other) && store.areFriends(one, other);
    }

    public Decision canDirectMessage(UUID senderId, UUID targetId) {
        return decide(senderId, targetId, false);
    }

    public Decision canDirectCall(UUID callerId, UUID targetId) {
        return decide(callerId, targetId, true);
    }

    private Decision decide(UUID actorId, UUID targetId, boolean call) {
        if (actorId.equals(targetId)) {
            return new Decision(false, false);
        }
        DirectContactCache.Pair pair = cache.pair(actorId, targetId).orElseGet(() -> loadPair(actorId, targetId));
        if (pair.blocked()) {
            return new Decision(false, true);
        }
        PrivacySettings privacy = privacyOf(targetId);
        ContactPolicy policy = call ? privacy.callPolicy() : privacy.dmPolicy();
        return new Decision(policy.allows(pair.friends(), pair.sharesGroup()), false);
    }

    private DirectContactCache.Pair loadPair(UUID actorId, UUID targetId) {
        boolean blocked = blocksEnabled
                && (blocks.existsByIdBlockerIdAndIdBlockedId(actorId, targetId)
                || blocks.existsByIdBlockerIdAndIdBlockedId(targetId, actorId));
        boolean friends = areFriends(actorId, targetId);
        boolean sharesGroup = members.existsSharedGroup(actorId, targetId);
        DirectContactCache.Pair pair = new DirectContactCache.Pair(blocked, friends, sharesGroup);
        // Strangers are not kept: joining the same group has to count at once.
        if (blocked || friends || sharesGroup) {
            cache.putPair(actorId, targetId, pair);
        }
        return pair;
    }

    /** With the feature off everybody has the settings from before it: friends do not exist, groups count. */
    public PrivacySettings privacyOf(UUID userId) {
        if (!friendsEnabled) {
            return PrivacySettings.DEFAULTS;
        }
        return cache.privacy(userId).orElseGet(() -> {
            PrivacySettings loaded = store.privacyOf(userId);
            cache.putPrivacy(userId, loaded);
            return loaded;
        });
    }

    @Transactional
    public PrivacySettings changePrivacy(UUID userId, PrivacySettings change) {
        FriendController.requireEnabled(friendsEnabled);
        if (change.dmPolicy() == null && change.callPolicy() == null) {
            throw new IllegalArgumentException("Choose who can message or call you");
        }
        PrivacySettings saved = store.savePrivacy(userId, change);
        cache.clearPrivacy(userId);
        return saved;
    }
}
