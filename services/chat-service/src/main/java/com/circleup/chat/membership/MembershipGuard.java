package com.circleup.chat.membership;

import com.circleup.chat.direct.DirectConversationStore;
import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.grpc.client.GroupServiceException;
import com.circleup.chat.rules.EffectiveChatRules;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Checks whether a user belongs to a group or a 1:1 direct conversation, and enforces
 * mutual blocks on direct messaging.
 */
@Component
public class MembershipGuard {

    private static final Logger log = LoggerFactory.getLogger(MembershipGuard.class);

    private final GroupServiceClient groupServiceClient;
    private final DirectConversationStore directConversations;

    public MembershipGuard(GroupServiceClient groupServiceClient) {
        this(groupServiceClient, null);
    }

    @Autowired
    public MembershipGuard(
            GroupServiceClient groupServiceClient,
            DirectConversationStore directConversations
    ) {
        this.groupServiceClient = groupServiceClient;
        this.directConversations = directConversations;
    }

    public boolean isDirect(UUID conversationId) {
        return directConversations != null && directConversations.findParticipants(conversationId).isPresent();
    }

    public Optional<UUID> directPeerId(UUID conversationId, UUID userId) {
        if (directConversations == null) {
            return Optional.empty();
        }
        return directConversations.findParticipants(conversationId)
                .filter(pair -> pair.includes(userId))
                .map(pair -> pair.peerOf(userId));
    }

    /**
     * @throws ChatException FORBIDDEN for a non-member/non-participant, UNAVAILABLE when Group Service cannot answer
     */
    public void requireMember(UUID groupId, UUID userId) {
        Optional<DirectConversationStore.Pair> direct = directConversations == null
                ? Optional.empty()
                : directConversations.findParticipants(groupId);
        if (direct.isPresent()) {
            if (!direct.get().includes(userId)) {
                throw new ChatException(Reason.FORBIDDEN, "You are not a participant of this conversation");
            }
            return;
        }
        boolean member;
        try {
            member = groupServiceClient.isMember(groupId, userId);
        } catch (GroupServiceException ex) {
            log.warn("Could not check membership of group {}", groupId, ex);
            throw new ChatException(Reason.UNAVAILABLE, "Chat is not available right now; try again", ex);
        }
        if (!member) {
            throw new ChatException(Reason.FORBIDDEN, "You are not a member of this group");
        }
    }

    /**
     * Checks that a participant of a direct conversation is allowed to write (no block in either
     * direction and {@code directMessagesEnabled}). No-op for group conversations.
     */
    public void requireCanWriteDirect(UUID conversationId, UUID actorId, EffectiveChatRules rules) {
        Optional<DirectConversationStore.Pair> direct = directConversations == null
                ? Optional.empty()
                : directConversations.findParticipants(conversationId);
        if (direct.isEmpty()) {
            return;
        }
        DirectConversationStore.Pair pair = direct.get();
        if (!pair.includes(actorId)) {
            throw new ChatException(Reason.FORBIDDEN, "You are not a participant of this conversation");
        }
        if (!rules.directMessagesEnabled()) {
            throw new ChatException(Reason.FORBIDDEN, "Direct messages are turned off");
        }
        boolean blocked;
        try {
            blocked = groupServiceClient.isBlocked(pair.low(), pair.high());
        } catch (GroupServiceException ex) {
            log.warn("Could not check block state for conversation {}", conversationId, ex);
            throw new ChatException(Reason.UNAVAILABLE, "Chat is not available right now; try again", ex);
        }
        if (blocked) {
            throw new ChatException(Reason.FORBIDDEN, "You cannot send messages in this conversation");
        }
    }

    /** @return true if this is a direct conversation where either user blocked the other (or lookup failed) */
    public boolean isDirectBlocked(UUID conversationId) {
        Optional<DirectConversationStore.Pair> direct = directConversations == null
                ? Optional.empty()
                : directConversations.findParticipants(conversationId);
        if (direct.isEmpty()) {
            return false;
        }
        try {
            return groupServiceClient.isBlocked(direct.get().low(), direct.get().high());
        } catch (GroupServiceException ex) {
            return true;
        }
    }

    /**
     * The conversation's current participants or group members, for a participant/member of it.
     *
     * @throws ChatException FORBIDDEN for a non-member, UNAVAILABLE when Group Service cannot answer
     */
    public List<UUID> requireMemberAndList(UUID groupId, UUID userId) {
        Optional<DirectConversationStore.Pair> direct = directConversations == null
                ? Optional.empty()
                : directConversations.findParticipants(groupId);
        if (direct.isPresent()) {
            DirectConversationStore.Pair pair = direct.get();
            if (!pair.includes(userId)) {
                throw new ChatException(Reason.FORBIDDEN, "You are not a participant of this conversation");
            }
            return List.of(pair.low(), pair.high());
        }
        List<UUID> members;
        try {
            members = groupServiceClient.memberIds(groupId);
        } catch (GroupServiceException ex) {
            log.warn("Could not list the members of group {}", groupId, ex);
            throw new ChatException(Reason.UNAVAILABLE, "Chat is not available right now; try again", ex);
        }
        if (!members.contains(userId)) {
            throw new ChatException(Reason.FORBIDDEN, "You are not a member of this group");
        }
        return members;
    }

    /**
     * Requires the caller to be a group {@code OWNER} or {@code ADMIN}, or either participant in a
     * direct conversation.
     *
     * @throws ChatException FORBIDDEN for non-members or plain group members, UNAVAILABLE when Group Service cannot answer
     */
    public void requireAdminOrOwner(UUID groupId, UUID userId) {
        Optional<DirectConversationStore.Pair> direct = directConversations == null
                ? Optional.empty()
                : directConversations.findParticipants(groupId);
        if (direct.isPresent()) {
            if (!direct.get().includes(userId)) {
                throw new ChatException(Reason.FORBIDDEN, "You are not a participant of this conversation");
            }
            return;
        }
        String role;
        try {
            role = groupServiceClient.memberRole(groupId, userId).orElse(null);
        } catch (GroupServiceException ex) {
            log.warn("Could not check membership role of group {}", groupId, ex);
            throw new ChatException(Reason.UNAVAILABLE, "Chat is not available right now; try again", ex);
        }
        if (role == null) {
            throw new ChatException(Reason.FORBIDDEN, "You are not a member of this group");
        }
        if (!"OWNER".equals(role) && !"ADMIN".equals(role)) {
            throw new ChatException(Reason.FORBIDDEN, "Only group owners and admins can pin or unpin messages");
        }
    }
}
