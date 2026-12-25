package com.circleup.chat.messages;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.live.ChatEvent;
import com.circleup.chat.live.ChatEventPublisher;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.messages.MessageRepository.ReactionRow;
import com.circleup.chat.notify.OfflineMemberNotifier;
import com.circleup.chat.reads.ChatReadStore;
import com.circleup.chat.rules.ChatRuleService;
import com.circleup.chat.rules.EffectiveChatRules;
import com.circleup.common.security.CurrentUser;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;

/**
 * Sends, deletes and reads chat messages. Only members of the group can do any of it, and a message
 * must pass the chat rules R-CHAT-1 to R-CHAT-3 of the sender. Each new or deleted message is
 * published to the members who have the chat open ({@code /ws/chat}); the others are notified.
 */
@Service
public class MessageService {

    public static final int DEFAULT_PAGE_SIZE = 50;
    public static final int MAX_PAGE_SIZE = 100;
    /** Longest SYSTEM message, in characters (the most R-CHAT-2 allows a member). */
    public static final int MAX_SYSTEM_MESSAGE_LENGTH = 4000;

    public static final int MAX_SEARCH_LENGTH = 100;
    /** Later than any message: where a search without {@code before} starts. */
    private static final Instant END_OF_TIME = Instant.parse("9999-01-01T00:00:00Z");
    private static final Logger log = LoggerFactory.getLogger(MessageService.class);

    private final MessageRepository messageRepository;
    private final MembershipGuard membership;
    private final ChatRuleService ruleService;
    private final SendRateLimiter rateLimiter;
    private final ChatReadStore readStore;
    private final ChatEventPublisher events;
    private final OfflineMemberNotifier notifier;
    private final Clock clock;
    // Not constructor arguments, so that code built without Spring gets every feature.
    @Value("${FEATURE_MESSAGE_REPLIES:true}")
    private boolean replies = true;
    @Value("${FEATURE_MESSAGE_REACTIONS:true}")
    private boolean reactions = true;
    @Value("${FEATURE_CHAT_SEARCH:true}")
    private boolean searchOn = true;
    @Value("${FEATURE_CHAT_PHOTOS:true}")
    private boolean photosOn = true;
    @Value("${FEATURE_CHAT_FILES:true}")
    private boolean filesOn = true;

    public MessageService(
            MessageRepository messageRepository,
            MembershipGuard membership,
            ChatRuleService ruleService,
            SendRateLimiter rateLimiter,
            ChatReadStore readStore,
            ChatEventPublisher events,
            OfflineMemberNotifier notifier,
            Clock clock
    ) {
        this.messageRepository = messageRepository;
        this.membership = membership;
        this.ruleService = ruleService;
        this.rateLimiter = rateLimiter;
        this.readStore = readStore;
        this.events = events;
        this.notifier = notifier;
        this.clock = clock;
    }

    /**
     * Stores a message from {@code sender} in the group, publishes it to the members who have the
     * chat open and notifies the others. The sender's read position moves to it.
     *
     * @return the stored message; {@code created} is false when {@code clientMessageId} names a
     *         message the sender already stored in this group
     * @throws ChatException BAD_REQUEST for an empty or too long message, FORBIDDEN for a non-member
     *                       or when chat is off, TOO_MANY_REQUESTS past R-CHAT-3, UNAVAILABLE when
     *                       Group Service cannot answer
     */
    public SendResult send(CurrentUser sender, UUID groupId, String rawBody, UUID clientMessageId) {
        return send(sender, groupId, rawBody, clientMessageId, null);
    }

    /**
     * As {@link #send(CurrentUser, UUID, String, UUID)}, answering the message {@code replyToId}
     * unless it is null.
     *
     * @throws ChatException also BAD_REQUEST when {@code replyToId} is not a member's message of this
     *                       group, is deleted, or replies are switched off
     */
    public SendResult send(CurrentUser sender, UUID groupId, String rawBody, UUID clientMessageId, UUID replyToId) {
        String body = rawBody == null ? "" : rawBody.strip();
        if (body.isEmpty()) {
            throw new ChatException(Reason.BAD_REQUEST, "Message must not be empty");
        }
        membership.requireMember(groupId, sender.userId());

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
                return new SendResult(toDtos(List.of(stored.get())).getFirst(), false);
            }
        }
        MessageEntity answered = replyToId == null ? null : findAnswered(groupId, replyToId);
        if (!rateLimiter.tryAcquire(groupId, sender.userId(), rules.maxMessagesPerMinute())) {
            throw new ChatException(Reason.TOO_MANY_REQUESTS,
                    "You can send " + rules.maxMessagesPerMinute() + " messages a minute; wait a moment");
        }

        MessageEntity message = MessageEntity.reply(groupId, sender.userId(), body, clientMessageId, replyToId, now());
        MessageDto stored;
        try {
            stored = MessageDto.from(messageRepository.saveAndFlush(message),
                    answered == null ? null : QuotedMessage.from(answered), null);
        } catch (DataIntegrityViolationException ex) {
            // A retry with the same clientMessageId got in first.
            if (clientMessageId != null) {
                Optional<MessageEntity> first = findRetry(groupId, sender.userId(), clientMessageId);
                if (first.isPresent()) {
                    return new SendResult(toDtos(List.of(first.get())).getFirst(), false);
                }
            }
            throw ex;
        }
        markOwnMessageRead(stored);
        events.publish(ChatEvent.message(stored));
        notifier.messageSent(stored);
        return new SendResult(stored, true);
    }

    /**
     * Stores an {@code IMAGE} or {@code FILE} message pointing at an attachment already uploaded to
     * Media Service, with an optional caption.
     */
    public SendResult sendAttachment(
            CurrentUser sender,
            UUID groupId,
            String rawCaption,
            UUID clientMessageId,
            UUID replyToId,
            AttachmentRequest attachment
    ) {
        if (attachment == null || attachment.attachmentId() == null) {
            throw new ChatException(Reason.BAD_REQUEST, "attachmentId is required");
        }
        String rawKind = attachment.kind() == null ? "" : attachment.kind().strip().toUpperCase(Locale.ROOT);
        MessageType type;
        if ("IMAGE".equals(rawKind)) {
            if (!photosOn) {
                throw new ChatException(Reason.NOT_FOUND, "Chat photos are turned off");
            }
            type = MessageType.IMAGE;
        } else if ("FILE".equals(rawKind)) {
            if (!filesOn) {
                throw new ChatException(Reason.NOT_FOUND, "Chat files are turned off");
            }
            type = MessageType.FILE;
        } else {
            throw new ChatException(Reason.BAD_REQUEST, "attachment.kind must be IMAGE or FILE");
        }

        String fileName = attachment.fileName() == null ? "" : attachment.fileName().strip();
        if (fileName.isEmpty() || fileName.length() > 255) {
            throw new ChatException(Reason.BAD_REQUEST, "attachment.fileName must be 1 to 255 characters");
        }
        String contentType = attachment.contentType() == null ? "" : attachment.contentType().strip();
        if (contentType.isEmpty() || contentType.length() > 128) {
            throw new ChatException(Reason.BAD_REQUEST, "attachment.contentType is required");
        }
        long sizeBytes = attachment.sizeBytes() == null ? 0L : attachment.sizeBytes();
        if (sizeBytes <= 0L) {
            throw new ChatException(Reason.BAD_REQUEST, "attachment.sizeBytes must be positive");
        }

        String caption = rawCaption == null ? "" : rawCaption.strip();
        String storedBody = caption.isEmpty() ? null : caption;

        membership.requireMember(groupId, sender.userId());
        EffectiveChatRules rules = ruleService.getEffectiveRules(sender.orgId(), sender.region());
        if (!rules.chatEnabled()) {
            throw new ChatException(Reason.FORBIDDEN, "Chat is turned off");
        }
        if (storedBody != null && storedBody.codePointCount(0, storedBody.length()) > rules.maxMessageLength()) {
            throw new ChatException(Reason.BAD_REQUEST,
                    "Caption must be at most " + rules.maxMessageLength() + " characters");
        }

        if (clientMessageId != null) {
            Optional<MessageEntity> stored = findRetry(groupId, sender.userId(), clientMessageId);
            if (stored.isPresent()) {
                return new SendResult(toDtos(List.of(stored.get())).getFirst(), false);
            }
        }
        MessageEntity answered = replyToId == null ? null : findAnswered(groupId, replyToId);
        if (!rateLimiter.tryAcquire(groupId, sender.userId(), rules.maxMessagesPerMinute())) {
            throw new ChatException(Reason.TOO_MANY_REQUESTS,
                    "You can send " + rules.maxMessagesPerMinute() + " messages a minute; wait a moment");
        }

        MessageEntity message = MessageEntity.attachment(
                groupId,
                sender.userId(),
                type,
                storedBody,
                clientMessageId,
                replyToId,
                attachment.attachmentId(),
                fileName,
                contentType,
                sizeBytes,
                now()
        );
        MessageDto stored;
        try {
            stored = MessageDto.from(messageRepository.saveAndFlush(message),
                    answered == null ? null : QuotedMessage.from(answered), null);
        } catch (DataIntegrityViolationException ex) {
            if (clientMessageId != null) {
                Optional<MessageEntity> first = findRetry(groupId, sender.userId(), clientMessageId);
                if (first.isPresent()) {
                    return new SendResult(toDtos(List.of(first.get())).getFirst(), false);
                }
            }
            throw ex;
        }
        markOwnMessageRead(stored);
        events.publish(ChatEvent.message(stored));
        notifier.messageSent(stored);
        return new SendResult(stored, true);
    }

    /**
     * Deletes one of the user's own messages: its text is cleared and members with the chat open
     * see it go. Deleting a message again returns it unchanged.
     *
     * @return the deleted message, without its text
     * @throws ChatException FORBIDDEN for a non-member or someone else's (or a SYSTEM) message,
     *                       NOT_FOUND if the group has no such message, UNAVAILABLE when Group
     *                       Service cannot answer
     */
    public MessageDto delete(UUID userId, UUID groupId, UUID messageId) {
        membership.requireMember(groupId, userId);
        MessageEntity message = messageRepository.findByIdAndGroupId(messageId, groupId)
                .orElseThrow(() -> new ChatException(Reason.NOT_FOUND, "There is no such message in this group"));
        if (!userId.equals(message.getSenderId())) {
            throw new ChatException(Reason.FORBIDDEN, "You can only delete your own messages");
        }
        if (message.isDeleted()) {
            return MessageDto.from(message);
        }
        message.markDeleted(userId, now());
        MessageDto deleted = MessageDto.from(messageRepository.saveAndFlush(message));
        events.publish(ChatEvent.deleted(deleted));
        return deleted;
    }

    /**
     * Stores a SYSTEM message from CircleUp itself (no sender), such as "Video call started", and
     * publishes it like any other. Nobody is notified: whoever caused it notifies on its own.
     *
     * @throws ChatException BAD_REQUEST for an empty body or one over
     *                       {@value #MAX_SYSTEM_MESSAGE_LENGTH} characters
     */
    public MessageDto postSystemMessage(UUID groupId, String rawBody) {
        String body = rawBody == null ? "" : rawBody.strip();
        if (body.isEmpty()) {
            throw new ChatException(Reason.BAD_REQUEST, "Message must not be empty");
        }
        if (body.codePointCount(0, body.length()) > MAX_SYSTEM_MESSAGE_LENGTH) {
            throw new ChatException(Reason.BAD_REQUEST,
                    "Message must be at most " + MAX_SYSTEM_MESSAGE_LENGTH + " characters");
        }
        MessageDto stored = MessageDto.from(messageRepository.saveAndFlush(MessageEntity.system(groupId, body, now())));
        events.publish(ChatEvent.message(stored));
        return stored;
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
        membership.requireMember(groupId, userId);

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
        List<MessageDto> items = toDtos(newestFirst.subList(0, Math.min(size, newestFirst.size())));
        Collections.reverse(items);
        UUID nextBefore = hasMore ? items.getFirst().messageId() : null;
        return new MessageHistoryResponse(List.copyOf(items), hasMore, nextBefore);
    }

    /**
     * Up to {@code limit} messages of members that contain {@code rawQuery}, in any case, newest
     * first. With {@code before}, only those older than that message.
     *
     * @throws ChatException BAD_REQUEST for an empty query or one over {@value #MAX_SEARCH_LENGTH}
     *                       characters, a limit outside 1 to {@value #MAX_PAGE_SIZE} or a
     *                       {@code before} that is not a message of the group, FORBIDDEN for a
     *                       non-member, NOT_FOUND when search is switched off, UNAVAILABLE when Group
     *                       Service cannot answer
     */
    public MessageSearchResponse search(UUID userId, UUID groupId, String rawQuery, UUID before, Integer limit) {
        if (!searchOn) {
            throw new ChatException(Reason.NOT_FOUND, "Chat search is switched off");
        }
        String query = rawQuery == null ? "" : rawQuery.strip();
        if (query.isEmpty() || query.codePointCount(0, query.length()) > MAX_SEARCH_LENGTH) {
            throw new ChatException(Reason.BAD_REQUEST, "q must be 1 to " + MAX_SEARCH_LENGTH + " characters");
        }
        int size = limit == null ? DEFAULT_PAGE_SIZE : limit;
        if (size < 1 || size > MAX_PAGE_SIZE) {
            throw new ChatException(Reason.BAD_REQUEST, "limit must be between 1 and " + MAX_PAGE_SIZE);
        }
        membership.requireMember(groupId, userId);
        Instant beforeTime = END_OF_TIME;
        UUID beforeId = groupId;
        if (before != null) {
            beforeId = before;
            beforeTime = messageRepository.findByIdAndGroupId(before, groupId)
                    .orElseThrow(() -> new ChatException(Reason.BAD_REQUEST, "before is not a message of this group"))
                    .getCreatedAt();
        }
        // Taken literally: "50%" finds "50%", not everything after 50.
        String pattern = "%" + query.toLowerCase(Locale.ROOT).replaceAll("([!%_])", "!$1") + "%";
        List<MessageEntity> found = messageRepository.search(groupId, pattern, beforeTime, beforeId,
                PageRequest.of(0, size + 1));
        boolean hasMore = found.size() > size;
        List<MessageDto> items = toDtos(found.subList(0, Math.min(size, found.size())));
        return new MessageSearchResponse(items, hasMore, hasMore ? items.getLast().messageId() : null);
    }

    private MessageEntity findAnswered(UUID groupId, UUID replyToId) {
        if (!replies) {
            throw new ChatException(Reason.BAD_REQUEST, "Replies are switched off");
        }
        return messageRepository.findByIdAndGroupId(replyToId, groupId)
                .filter(message -> message.getType() != MessageType.SYSTEM && !message.isDeleted())
                .orElseThrow(() -> new ChatException(Reason.BAD_REQUEST, "The message you reply to is no longer there"));
    }

    /** With the messages they answer, as those are now, and their reactions. In the same order, in a list that can change. */
    private List<MessageDto> toDtos(List<MessageEntity> messages) {
        Set<UUID> answeredIds = messages.stream()
                .filter(message -> replies && !message.isDeleted() && message.getReplyToId() != null)
                .map(MessageEntity::getReplyToId)
                .collect(Collectors.toSet());
        Map<UUID, QuotedMessage> answered = answeredIds.isEmpty()
                ? Map.of()
                : messageRepository.findAllById(answeredIds).stream()
                        .collect(Collectors.toMap(MessageEntity::getId, QuotedMessage::from));
        Map<UUID, List<ReactionDto>> reactionsById = reactionsOf(messages);
        List<MessageDto> items = new ArrayList<>(messages.size());
        for (MessageEntity message : messages) {
            UUID replyToId = message.getReplyToId();
            items.add(MessageDto.from(message, replyToId == null ? null : answered.get(replyToId),
                    reactionsById.get(message.getId())));
        }
        return items;
    }

    private Map<UUID, List<ReactionDto>> reactionsOf(List<MessageEntity> messages) {
        if (!reactions || messages.isEmpty()) {
            return Map.of();
        }
        Map<UUID, Map<String, List<UUID>>> byMessage = new HashMap<>();
        for (ReactionRow row : messageRepository.findReactions(messages.stream().map(MessageEntity::getId).toList())) {
            byMessage.computeIfAbsent(row.getMessageId(), ignored -> new LinkedHashMap<>())
                    .computeIfAbsent(row.getEmoji(), ignored -> new ArrayList<>())
                    .add(row.getUserId());
        }
        Map<UUID, List<ReactionDto>> result = new HashMap<>();
        byMessage.forEach((messageId, byEmoji) -> result.put(messageId, byEmoji.entrySet().stream()
                .map(entry -> new ReactionDto(entry.getKey(), entry.getValue()))
                .toList()));
        return result;
    }

    private Optional<MessageEntity> findRetry(UUID groupId, UUID senderId, UUID clientMessageId) {
        return messageRepository.findByGroupIdAndSenderIdAndClientMessageId(groupId, senderId, clientMessageId);
    }

    /** A failure here must not fail a send that is already stored. */
    private void markOwnMessageRead(MessageDto message) {
        try {
            readStore.advance(message.groupId(), message.senderId(), message.messageId(), message.createdAt(), now());
            notifier.chatRead(message.groupId(), message.senderId());
        } catch (RuntimeException ex) {
            log.warn("Could not move the read position of the sender of message {}", message.messageId(), ex);
        }
    }

    /** Microseconds, as PostgreSQL stores them, so the history cursor compares what was stored. */
    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }
}
