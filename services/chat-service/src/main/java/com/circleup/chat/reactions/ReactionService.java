package com.circleup.chat.reactions;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.live.ChatEvent;
import com.circleup.chat.live.ChatEventPublisher;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.messages.MessageEntity;
import com.circleup.chat.messages.MessageRepository;
import com.circleup.chat.messages.MessageType;
import com.circleup.chat.rules.ChatRuleService;
import com.circleup.common.security.CurrentUser;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * Sets and removes a member's emoji on a message, and tells the members with the chat open. Nobody
 * is notified, and it does not count as an unread message.
 */
@Service
public class ReactionService {

    /** What the apps offer; anything else is refused. */
    public static final List<String> ALLOWED = List.of("👍", "❤️", "😂", "😮", "😢", "🙏", "🔥", "🎉");

    private final MessageRepository messages;
    private final MembershipGuard membership;
    private final ChatRuleService rules;
    private final ReactionStore store;
    private final ChatEventPublisher events;
    private final boolean enabled;

    public ReactionService(
            MessageRepository messages,
            MembershipGuard membership,
            ChatRuleService rules,
            ReactionStore store,
            ChatEventPublisher events,
            @Value("${FEATURE_MESSAGE_REACTIONS:true}") boolean enabled
    ) {
        this.messages = messages;
        this.membership = membership;
        this.rules = rules;
        this.store = store;
        this.events = events;
        this.enabled = enabled;
    }

    /**
     * Puts {@code emoji} on the message, in place of the one this member had.
     *
     * @throws ChatException BAD_REQUEST for an emoji that is not in {@link #ALLOWED}, FORBIDDEN for a
     *                       non-member or when chat is off (R-CHAT-1), NOT_FOUND if the group has no
     *                       such message from a member, it is deleted, or reactions are switched off,
     *                       UNAVAILABLE when Group Service cannot answer
     */
    public void react(CurrentUser user, UUID groupId, UUID messageId, String emoji) {
        check(user, groupId, messageId);
        if (emoji == null || !ALLOWED.contains(emoji)) {
            throw new ChatException(Reason.BAD_REQUEST, "emoji must be one of " + String.join(" ", ALLOWED));
        }
        if (store.set(messageId, user.userId(), emoji)) {
            events.publish(ChatEvent.reaction(groupId, messageId, user.userId(), emoji));
        }
    }

    /** Takes this member's emoji off the message; nothing happens if there is none. Throws as above. */
    public void remove(CurrentUser user, UUID groupId, UUID messageId) {
        check(user, groupId, messageId);
        if (store.remove(messageId, user.userId())) {
            events.publish(ChatEvent.reaction(groupId, messageId, user.userId(), null));
        }
    }

    private void check(CurrentUser user, UUID groupId, UUID messageId) {
        if (!enabled) {
            throw new ChatException(Reason.NOT_FOUND, "Reactions are switched off");
        }
        var access = membership.requireChatAccess(groupId, user.userId());
        membership.requireNotMutedOrFrozen(access);
        var effectiveRules = rules.getEffectiveRules(user.orgId(), user.region());
        if (!effectiveRules.chatEnabled()) {
            throw new ChatException(Reason.FORBIDDEN, "Chat is turned off");
        }
        membership.requireCanWriteDirect(groupId, user.userId(), effectiveRules);
        messages.findByIdAndGroupId(messageId, groupId)
                .filter(message -> message.getType() != MessageType.SYSTEM)
                .filter(message -> !message.isDeleted())
                .map(MessageEntity::getId)
                .orElseThrow(() -> new ChatException(Reason.NOT_FOUND, "There is no such message in this group"));
    }
}
