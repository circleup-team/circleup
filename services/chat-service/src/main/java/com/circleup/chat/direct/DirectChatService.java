package com.circleup.chat.direct;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.membership.MembershipGuard;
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
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * Opens, lists, and guards 1:1 direct conversations. Who may write to whom is up to Group Service: blocks and
 * the privacy setting of the other person.
 */
@Service
public class DirectChatService {

    public static final String MSG_DIRECT_DISABLED = "Direct messages are turned off";
    public static final String MSG_NOT_PARTICIPANT = "You are not a participant of this conversation";

    private final DirectConversationStore store;
    private final MembershipGuard membership;
    private final ChatRuleService ruleService;
    private final Clock clock;

    @Value("${FEATURE_DIRECT_CHAT:true}")
    private boolean enabled = true;

    @Value("${FEATURE_DIRECT_CHAT_MUTE:true}")
    private boolean muteEnabled = true;

    @Autowired
    public DirectChatService(
            DirectConversationStore store,
            MembershipGuard membership,
            ChatRuleService ruleService,
            Clock clock
    ) {
        this.store = store;
        this.membership = membership;
        this.ruleService = ruleService;
        this.clock = clock;
    }

    public void setEnabled(boolean enabled) {
        this.enabled = enabled;
    }

    /**
     * Opens an existing direct chat (even if the caller may no longer write, so history stays readable) or
     * creates a new one after checking the rules and that the other one accepts messages from the caller.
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
        membership.requireCanDirectMessage(caller.userId(), targetUserId);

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
        try {
            membership.requireCanDirectMessage(caller.userId(), conv.peerUserId());
        } catch (ChatException ex) {
            String reason = ex.getReason() == Reason.UNAVAILABLE
                    ? "Unable to verify messaging availability right now."
                    : ex.getMessage();
            return new DirectChatDto(conv.conversationId(), conv.peerUserId(), conv.createdAt(),
                    false, reason, ex.getCode(), false);
        }
        return new DirectChatDto(conv.conversationId(), conv.peerUserId(), conv.createdAt(), true, null);
    }
}
