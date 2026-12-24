package com.circleup.chat.messages;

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
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;

/**
 * Sends chat messages and reads a group's history. Only members of the group can do either, and a
 * message must pass the chat rules R-CHAT-1 to R-CHAT-3 of the sender.
 */
@Service
public class MessageService {

    public static final int DEFAULT_PAGE_SIZE = 50;
    public static final int MAX_PAGE_SIZE = 100;

    private static final Logger log = LoggerFactory.getLogger(MessageService.class);

    private final MessageRepository messageRepository;
    private final GroupServiceClient groupServiceClient;
    private final ChatRuleService ruleService;
    private final SendRateLimiter rateLimiter;
    private final Clock clock;

    public MessageService(
            MessageRepository messageRepository,
            GroupServiceClient groupServiceClient,
            ChatRuleService ruleService,
            SendRateLimiter rateLimiter,
            Clock clock
    ) {
        this.messageRepository = messageRepository;
        this.groupServiceClient = groupServiceClient;
        this.ruleService = ruleService;
        this.rateLimiter = rateLimiter;
        this.clock = clock;
    }

    /**
     * Stores a message from {@code sender} in the group.
     *
     * @return the stored message; {@code created} is false when {@code clientMessageId} names a
     *         message the sender already stored in this group
     * @throws ChatException BAD_REQUEST for an empty or too long message, FORBIDDEN for a non-member
     *                       or when chat is off, TOO_MANY_REQUESTS past R-CHAT-3, UNAVAILABLE when
     *                       Group Service cannot answer
     */
    public SendResult send(CurrentUser sender, UUID groupId, String rawBody, UUID clientMessageId) {
        String body = rawBody == null ? "" : rawBody.strip();
        if (body.isEmpty()) {
            throw new ChatException(Reason.BAD_REQUEST, "Message must not be empty");
        }
        requireMember(groupId, sender.userId());

        EffectiveChatRules rules = ruleService.getEffectiveRules(sender.orgId(), sender.region());
        if (!rules.chatEnabled()) {
            throw new ChatException(Reason.FORBIDDEN, "Chat is turned off");
        }
        if (body.codePointCount(0, body.length()) > rules.maxMessageLength()) {
            throw new ChatException(Reason.BAD_REQUEST,
                    "Message must be at most " + rules.maxMessageLength() + " characters");
        }

        if (clientMessageId != null) {
            Optional<MessageEntity> stored = findRetry(groupId, sender.userId(), clientMessageId);
            if (stored.isPresent()) {
                return new SendResult(MessageDto.from(stored.get()), false);
            }
        }
        if (!rateLimiter.tryAcquire(groupId, sender.userId(), rules.maxMessagesPerMinute())) {
            throw new ChatException(Reason.TOO_MANY_REQUESTS,
                    "You can send " + rules.maxMessagesPerMinute() + " messages a minute; wait a moment");
        }

        // Microseconds, as PostgreSQL stores them, so the history cursor compares what was stored.
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        MessageEntity message = MessageEntity.text(groupId, sender.userId(), body, clientMessageId, now);
        try {
            return new SendResult(MessageDto.from(messageRepository.saveAndFlush(message)), true);
        } catch (DataIntegrityViolationException ex) {
            // A retry with the same clientMessageId got in first.
            if (clientMessageId != null) {
                Optional<MessageEntity> stored = findRetry(groupId, sender.userId(), clientMessageId);
                if (stored.isPresent()) {
                    return new SendResult(MessageDto.from(stored.get()), false);
                }
            }
            throw ex;
        }
    }

    /**
     * Returns up to {@code limit} messages of the group, oldest first, that come before the message
     * {@code before} (or the newest messages when it is null).
     *
     * @throws ChatException BAD_REQUEST for a limit outside 1 to {@value #MAX_PAGE_SIZE} or a
     *                       {@code before} that is not a message of the group, FORBIDDEN for a
     *                       non-member, UNAVAILABLE when Group Service cannot answer
     */
    public MessageHistoryResponse history(UUID userId, UUID groupId, UUID before, Integer limit) {
        int size = limit == null ? DEFAULT_PAGE_SIZE : limit;
        if (size < 1 || size > MAX_PAGE_SIZE) {
            throw new ChatException(Reason.BAD_REQUEST, "limit must be between 1 and " + MAX_PAGE_SIZE);
        }
        requireMember(groupId, userId);

        PageRequest page = PageRequest.of(0, size + 1);
        List<MessageEntity> newestFirst;
        if (before == null) {
            newestFirst = messageRepository.findNewest(groupId, page);
        } else {
            MessageEntity cursor = messageRepository.findByIdAndGroupId(before, groupId)
                    .orElseThrow(() -> new ChatException(Reason.BAD_REQUEST, "before is not a message of this group"));
            newestFirst = messageRepository.findBefore(groupId, cursor.getCreatedAt(), cursor.getId(), page);
        }

        boolean hasMore = newestFirst.size() > size;
        List<MessageDto> items = new ArrayList<>(newestFirst.subList(0, Math.min(size, newestFirst.size())).stream()
                .map(MessageDto::from)
                .toList());
        Collections.reverse(items);
        UUID nextBefore = hasMore ? items.getFirst().messageId() : null;
        return new MessageHistoryResponse(List.copyOf(items), hasMore, nextBefore);
    }

    private Optional<MessageEntity> findRetry(UUID groupId, UUID senderId, UUID clientMessageId) {
        return messageRepository.findByGroupIdAndSenderIdAndClientMessageId(groupId, senderId, clientMessageId);
    }

    private void requireMember(UUID groupId, UUID userId) {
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
}
