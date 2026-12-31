package com.circleup.chat.membership;

import com.circleup.chat.direct.DirectConversationStore;
import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.grpc.client.GroupServiceClient.ChatMemberAccessSnapshot;
import com.circleup.chat.grpc.client.GroupServiceException;
import com.circleup.chat.rules.EffectiveChatRules;
import com.circleup.common.error.ErrorCodes;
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

    public static final String MSG_BLOCKED = "You cannot send messages in this conversation";
    public static final String MSG_NOT_ALLOWED = "This person only accepts messages from friends";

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
     * Resolves group membership, role, per-member mute state, and group permissions for {@code userId}.
     * Falls back to {@link #memberRole} with permissive defaults only when {@code chatMemberAccess}
     * is unstubbed in isolated unit tests.
     */
    public ChatAccess requireChatAccess(UUID groupId, UUID userId) {
        requireMember(groupId, userId);
        if (isDirect(groupId)) {
            return ChatAccess.DIRECT;
        }
        Optional<ChatMemberAccessSnapshot> snapshot;
        try {
            snapshot = groupServiceClient.chatMemberAccess(groupId, userId);
        } catch (GroupServiceException ex) {
            log.warn("Could not load chat member access for group {}", groupId, ex);
            throw new ChatException(Reason.UNAVAILABLE, "Chat is not available right now; try again", ex);
        }
        if (snapshot == null || snapshot.isEmpty()) {
            String role;
            try {
                role = groupServiceClient.memberRole(groupId, userId).orElse(null);
            } catch (GroupServiceException ex) {
                log.warn("Could not check membership role of group {}", groupId, ex);
                throw new ChatException(Reason.UNAVAILABLE, "Chat is not available right now; try again", ex);
            }
            return ChatAccess.permissiveFallback(role);
        }
        ChatMemberAccessSnapshot resolved = snapshot.get();
        if (!resolved.member()) {
            throw new ChatException(Reason.FORBIDDEN, "You are not a member of this group");
        }
        boolean isOwner = "OWNER".equalsIgnoreCase(resolved.role());
        return new ChatAccess(
                false,
                resolved.role(),
                isOwner,
                !isOwner && resolved.chatMuted(),
                isOwner ? null : resolved.mutedUntil(),
                resolved.sendMessagesMode(),
                resolved.allowMemberMedia(),
                resolved.allowMemberFiles(),
                resolved.allowMemberVoice(),
                resolved.allowMemberPolls(),
                resolved.allowMemberPins(),
                resolved.slowModeSeconds(),
                resolved.frozen()
        );
    }

    public void requireCanSendInGroup(ChatAccess access) {
        if (access.directConversation()) {
            return;
        }
        if (access.frozen()) {
            throw new ChatException(Reason.FORBIDDEN, "This group is frozen and read-only");
        }
        if (access.owner()) {
            return;
        }
        if (access.chatMuted()) {
            String msg = access.mutedUntil() != null
                    ? "You are muted in this group chat until " + access.mutedUntil()
                    : "You are muted from sending messages in this group";
            throw new ChatException(Reason.FORBIDDEN, msg);
        }
        if ("OWNER_ONLY".equalsIgnoreCase(access.sendMessagesMode())) {
            throw new ChatException(Reason.FORBIDDEN, "Only the group owner can send messages in this group");
        }
    }

    public void requireNotMutedOrFrozen(ChatAccess access) {
        if (access.directConversation()) {
            return;
        }
        if (access.frozen()) {
            throw new ChatException(Reason.FORBIDDEN, "This group is frozen and read-only");
        }
        if (access.owner()) {
            return;
        }
        if (access.chatMuted()) {
            String msg = access.mutedUntil() != null
                    ? "You are muted in this group chat until " + access.mutedUntil()
                    : "You are muted from participating in this group";
            throw new ChatException(Reason.FORBIDDEN, msg);
        }
    }

    public void requireContentAllowed(ChatAccess access, ChatContentKind kind) {
        if (access.directConversation() || access.owner() || kind == null || kind == ChatContentKind.TEXT) {
            return;
        }
        switch (kind) {
            case MEDIA -> {
                if (!access.allowMemberMedia()) {
                    throw new ChatException(Reason.FORBIDDEN, "Only the group owner can send photos or videos right now");
                }
            }
            case FILE -> {
                if (!access.allowMemberFiles()) {
                    throw new ChatException(Reason.FORBIDDEN, "Only the group owner can send files right now");
                }
            }
            case VOICE -> {
                if (!access.allowMemberVoice()) {
                    throw new ChatException(Reason.FORBIDDEN, "Only the group owner can send voice messages right now");
                }
            }
            case POLL -> {
                if (!access.allowMemberPolls()) {
                    throw new ChatException(Reason.FORBIDDEN, "Only the group owner can create polls right now");
                }
            }
            case TEXT -> {
            }
        }
    }

    /**
     * @return true when direct chat is blocked or group rules / mute forbid sending messages
     */
    public boolean isSendRestricted(UUID groupId, UUID userId) {
        Optional<UUID> peer = directPeerId(groupId, userId);
        if (peer.isPresent()) {
            try {
                return !groupServiceClient.canDirectMessage(userId, peer.get()).allowed();
            } catch (GroupServiceException ex) {
                return true;
            }
        }
        try {
            return !requireChatAccess(groupId, userId).canSendMessages();
        } catch (ChatException ex) {
            return ex.getReason() == Reason.FORBIDDEN;
        }
    }

    /**
     * Checks that a participant of a direct conversation is allowed to write: no block in either direction,
     * the other one accepts their messages, and {@code directMessagesEnabled}. No-op for group conversations.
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
        requireCanDirectMessage(actorId, pair.peerOf(actorId));
    }

    /**
     * @throws ChatException FORBIDDEN with DM_NOT_ALLOWED or USER_BLOCKED, UNAVAILABLE when Group Service cannot
     *                       answer
     */
    public void requireCanDirectMessage(UUID senderId, UUID targetId) {
        GroupServiceClient.DirectContact contact;
        try {
            contact = groupServiceClient.canDirectMessage(senderId, targetId);
        } catch (GroupServiceException ex) {
            log.warn("Could not check whether {} may message {}", senderId, targetId, ex);
            throw new ChatException(Reason.UNAVAILABLE, "Chat is not available right now; try again", ex);
        }
        if (contact.blocked()) {
            throw new ChatException(Reason.FORBIDDEN, ErrorCodes.USER_BLOCKED, MSG_BLOCKED);
        }
        if (!contact.allowed()) {
            throw new ChatException(Reason.FORBIDDEN, ErrorCodes.DM_NOT_ALLOWED, MSG_NOT_ALLOWED);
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
     * Requires the caller to be allowed to pin and unpin: the group {@code OWNER}, a member who may
     * write while the owner lets members pin, or either participant in a direct conversation.
     *
     * @throws ChatException FORBIDDEN for everyone else, UNAVAILABLE when Group Service cannot answer
     */
    public void requireCanPin(UUID groupId, UUID userId) {
        ChatAccess access = requireChatAccess(groupId, userId);
        requireCanSendInGroup(access);
        if (!access.directConversation() && !access.owner() && !access.allowMemberPins()) {
            throw new ChatException(Reason.FORBIDDEN, "Only the group owner can pin or unpin messages");
        }
    }
}
