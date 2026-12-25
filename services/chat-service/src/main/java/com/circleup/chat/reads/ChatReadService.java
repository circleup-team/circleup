package com.circleup.chat.reads;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.live.ChatEvent;
import com.circleup.chat.live.ChatEventPublisher;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.messages.MessageEntity;
import com.circleup.chat.messages.MessageRepository;
import com.circleup.chat.notify.OfflineMemberNotifier;
import com.circleup.chat.reads.ChatReadStore.ReadPosition;
import com.circleup.chat.reads.ChatReadsResponse.MemberRead;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * How far each member has read a group's chat, and how many messages they have not read yet.
 */
@Service
public class ChatReadService {

    private final MessageRepository messageRepository;
    private final ChatReadStore readStore;
    private final MembershipGuard membership;
    private final OfflineMemberNotifier notifier;
    private final ChatEventPublisher events;
    private final Clock clock;
    private final boolean readTicks;

    public ChatReadService(
            MessageRepository messageRepository,
            ChatReadStore readStore,
            MembershipGuard membership,
            OfflineMemberNotifier notifier,
            ChatEventPublisher events,
            Clock clock,
            @Value("${FEATURE_READ_TICKS:true}") boolean readTicks
    ) {
        this.messageRepository = messageRepository;
        this.readStore = readStore;
        this.membership = membership;
        this.notifier = notifier;
        this.events = events;
        this.clock = clock;
        this.readTicks = readTicks;
    }

    /**
     * @throws ChatException FORBIDDEN for a non-member, UNAVAILABLE when Group Service cannot answer
     */
    public UnreadCountResponse unread(UUID userId, UUID groupId) {
        membership.requireMember(groupId, userId);
        return count(userId, groupId);
    }

    /**
     * Marks every message up to {@code messageId} as read. A position never moves back, so marking
     * an older message changes nothing. The member may be notified again about the next message,
     * and those with the chat open hear how far this one has read.
     *
     * @throws ChatException BAD_REQUEST without a message, NOT_FOUND if the group has no such
     *                       message, FORBIDDEN for a non-member, UNAVAILABLE when Group Service
     *                       cannot answer
     */
    public UnreadCountResponse markRead(UUID userId, UUID groupId, UUID messageId) {
        if (messageId == null) {
            throw new ChatException(Reason.BAD_REQUEST, "messageId is required");
        }
        membership.requireMember(groupId, userId);
        MessageEntity message = messageRepository.findByIdAndGroupId(messageId, groupId)
                .orElseThrow(() -> new ChatException(Reason.NOT_FOUND, "There is no such message in this group"));
        boolean moved = readStore.advance(groupId, userId, message.getId(), message.getCreatedAt(),
                clock.instant().truncatedTo(ChronoUnit.MICROS));
        notifier.chatRead(groupId, userId);
        if (moved && readTicks) {
            events.publish(ChatEvent.read(groupId, userId, message.getCreatedAt()));
        }
        return count(userId, groupId);
    }

    /**
     * How far every other current member has read, for the read ticks.
     *
     * @throws ChatException NOT_FOUND when read ticks are switched off, FORBIDDEN for a non-member,
     *                       UNAVAILABLE when Group Service cannot answer
     */
    public ChatReadsResponse reads(UUID userId, UUID groupId) {
        if (!readTicks) {
            throw new ChatException(Reason.NOT_FOUND, "Read ticks are switched off");
        }
        List<UUID> members = membership.requireMemberAndList(groupId, userId);
        Map<UUID, Instant> positions = readStore.lastReadAtByUser(groupId);
        return new ChatReadsResponse(groupId, members.stream()
                .filter(member -> !member.equals(userId))
                .map(member -> new MemberRead(member, positions.get(member)))
                .toList());
    }

    private UnreadCountResponse count(UUID userId, UUID groupId) {
        Optional<ReadPosition> position = readStore.find(groupId, userId);
        Instant after = position.map(ReadPosition::lastReadAt).orElse(Instant.EPOCH);
        long unread = messageRepository.countUnread(groupId, userId, after);
        return new UnreadCountResponse(groupId, unread, position.map(ReadPosition::lastReadMessageId).orElse(null));
    }
}
