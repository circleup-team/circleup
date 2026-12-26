package com.circleup.chat.direct;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.grpc.client.GroupServiceException;
import com.circleup.chat.rules.ChatRuleService;
import com.circleup.chat.rules.EffectiveChatRules;
import com.circleup.common.security.CurrentUser;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * Opens, lists, and guards 1:1 direct conversations between users who share at least one group and
 * have not blocked each other.
 */
@Service
public class DirectChatService {

    public static final String MSG_NOT_SHARED_GROUP = "You can only message people you share a group with";
    public static final String MSG_BLOCKED = "You cannot send messages in this conversation";
    public static final String MSG_DIRECT_DISABLED = "Direct messages are turned off";
    public static final String MSG_NOT_PARTICIPANT = "You are not a participant of this conversation";

    private static final Logger log = LoggerFactory.getLogger(DirectChatService.class);

    private final DirectConversationStore store;
    private final GroupServiceClient groupService;
    private final ChatRuleService ruleService;
    private final Clock clock;

    @Value("${FEATURE_DIRECT_CHAT:true}")
    private boolean enabled = true;

    @Value("${FEATURE_DIRECT_CHAT_MUTE:true}")
    private boolean muteEnabled = true;

    @Autowired
    public DirectChatService(
            DirectConversationStore store,
            GroupServiceClient groupService,
            ChatRuleService ruleService,
            Clock clock
    ) {
        this.store = store;
        this.groupService = groupService;
        this.ruleService = ruleService;
        this.clock = clock;
    }

    public void setEnabled(boolean enabled) {
        this.enabled = enabled;
    }

    /**
     * Opens an existing direct chat (even if later blocked, so history stays readable) or creates
     * a new one after verifying shared group membership, blocks, and rules.
     */
    public DirectChatDto openOrCreate(CurrentUser caller, UUID targetUserId) {
        if (!enabled) {
            throw new ChatException(Reason.NOT_FOUND, "Direct chats are switched off");
        }
        if (targetUserId == null || caller.userId().equals(targetUserId)) {
            throw new ChatException(Reason.BAD_REQUEST, "Choose another user to start a direct chat");
        }
        Optional<DirectConversation> existing = store.findByPair(caller.userId(), targetUserId);
        if (existing.isPresent()) {
            return toDto(caller, existing.get()).withMuted(mutedBy(caller).contains(existing.get().conversationId()));
        }

        EffectiveChatRules rules = ruleService.getEffectiveRules(caller.orgId(), caller.region());
        if (!rules.chatEnabled() || !rules.directMessagesEnabled()) {
            throw new ChatException(Reason.FORBIDDEN, MSG_DIRECT_DISABLED);
        }
        boolean sharesGroup;
        boolean blocked;
        try {
            sharesGroup = groupService.sharesGroup(caller.userId(), targetUserId);
            if (!sharesGroup) {
                throw new ChatException(Reason.FORBIDDEN, MSG_NOT_SHARED_GROUP);
            }
            blocked = groupService.isBlocked(caller.userId(), targetUserId);
        } catch (GroupServiceException ex) {
            log.warn("Could not check direct chat permission between {} and {}", caller.userId(), targetUserId, ex);
            throw new ChatException(Reason.UNAVAILABLE, "Could not reach Group Service. Try again", ex);
        }
        if (blocked) {
            throw new ChatException(Reason.FORBIDDEN, MSG_BLOCKED);
        }

        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        DirectConversation created = store.getOrCreate(caller.userId(), targetUserId, now);
        return new DirectChatDto(created.conversationId(), created.peerUserId(), created.createdAt(), true, null);
    }

    public List<DirectChatDto> listForUser(CurrentUser caller) {
        if (!enabled) {
            throw new ChatException(Reason.NOT_FOUND, "Direct chats are switched off");
        }
        Set<UUID> muted = mutedBy(caller);
        return store.listForUser(caller.userId()).stream()
                .map(conv -> toDto(caller, conv).withMuted(muted.contains(conv.conversationId())))
                .toList();
    }

    public DirectChatDto getForUser(CurrentUser caller, UUID conversationId) {
        if (!enabled) {
            throw new ChatException(Reason.NOT_FOUND, "Direct chats are switched off");
        }
        DirectConversationStore.Pair pair = store.findParticipants(conversationId)
                .filter(p -> p.includes(caller.userId()))
                .orElseThrow(() -> new ChatException(Reason.FORBIDDEN, MSG_NOT_PARTICIPANT));
        UUID peerId = pair.peerOf(caller.userId());
        DirectConversation conv = store.findByPair(caller.userId(), peerId)
                .orElseThrow(() -> new ChatException(Reason.FORBIDDEN, MSG_NOT_PARTICIPANT));
        return toDto(caller, conv).withMuted(mutedBy(caller).contains(conversationId));
    }

    /**
     * Turns the caller's notifications from this conversation off or on.
     *
     * @throws ChatException NOT_FOUND with FEATURE_DIRECT_CHAT_MUTE off, FORBIDDEN for anyone but the two people
     */
    public DirectChatDto setMuted(CurrentUser caller, UUID conversationId, boolean muted) {
        if (!muteEnabled) {
            throw new ChatException(Reason.NOT_FOUND, "Muting direct chats is switched off");
        }
        DirectChatDto chat = getForUser(caller, conversationId);
        store.setMuted(conversationId, caller.userId(), muted);
        return chat.withMuted(muted);
    }

    private Set<UUID> mutedBy(CurrentUser caller) {
        return muteEnabled ? store.mutedBy(caller.userId()) : Set.of();
    }

    private DirectChatDto toDto(CurrentUser caller, DirectConversation conv) {
        EffectiveChatRules rules = ruleService.getEffectiveRules(caller.orgId(), caller.region());
        if (!rules.chatEnabled() || !rules.directMessagesEnabled()) {
            return new DirectChatDto(
                    conv.conversationId(), conv.peerUserId(), conv.createdAt(), false, MSG_DIRECT_DISABLED);
        }
        boolean blocked = false;
        try {
            blocked = groupService.isBlocked(caller.userId(), conv.peerUserId());
        } catch (GroupServiceException ex) {
            log.warn("Could not check block state for direct conversation {}", conv.conversationId(), ex);
            return new DirectChatDto(
                    conv.conversationId(),
                    conv.peerUserId(),
                    conv.createdAt(),
                    false,
                    "Unable to verify messaging availability right now.");
        }
        if (blocked) {
            return new DirectChatDto(
                    conv.conversationId(), conv.peerUserId(), conv.createdAt(), false, MSG_BLOCKED);
        }
        return new DirectChatDto(conv.conversationId(), conv.peerUserId(), conv.createdAt(), true, null);
    }
}
