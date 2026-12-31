package com.circleup.chat.messages;

import com.circleup.chat.e2ee.E2eeService;
import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.live.ChatEvent;
import com.circleup.chat.live.ChatEventPublisher;
import com.circleup.chat.membership.ChatAccess;
import com.circleup.chat.membership.ChatContentKind;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.messages.MessageRepository.ReactionRow;
import com.circleup.chat.notify.OfflineMemberNotifier;
import com.circleup.chat.polls.PollDto;
import com.circleup.chat.polls.PollStore;
import com.circleup.chat.reads.ChatReadStore;
import com.circleup.chat.rules.ChatRuleService;
import com.circleup.chat.rules.EffectiveChatRules;
import com.circleup.chat.slowmode.SlowModeTracker;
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
import org.springframework.beans.factory.annotation.Autowired;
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

    public static final int MAX_VOICE_MS = 5 * 60 * 1000;

    public static final int DEFAULT_PAGE_SIZE = 50;
    public static final int MAX_PAGE_SIZE = 100;
    /** Longest SYSTEM message, in characters (the most R-CHAT-2 allows a member). */
    public static final int MAX_SYSTEM_MESSAGE_LENGTH = 4000;

    /** Longest preview of a card, in characters. */
    public static final int MAX_CARD_PREVIEW_LENGTH = 300;

    public static final int MAX_SEARCH_LENGTH = 100;
    /** Pins ended in one run of {@link PinExpiryJob}. */
    static final int MAX_EXPIRED_PINS = 200;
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
    private final PollStore pollStore;
    private SlowModeTracker slowModeTracker;
    private E2eeService e2eeService;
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
    @Value("${FEATURE_SHARED_MEDIA:true}")
    private boolean sharedOn = true;
    @Value("${FEATURE_DIRECT_CARDS:true}")
    private boolean directCards = true;
    @Value("${FEATURE_VOICE_MESSAGES:true}")
    private boolean voiceOn = true;
    @Value("${FEATURE_EDIT_MESSAGE:true}")
    private boolean editEnabled = true;
    @Value("${FEATURE_PIN_MESSAGE:true}")
    private boolean pinEnabled = true;
    @Value("${FEATURE_FORWARD_MESSAGE:true}")
    private boolean forwardEnabled = true;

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
        this(messageRepository, membership, ruleService, rateLimiter, readStore, events, notifier, clock, null);
    }

    @Autowired
    public MessageService(
            MessageRepository messageRepository,
            MembershipGuard membership,
            ChatRuleService ruleService,
            SendRateLimiter rateLimiter,
            ChatReadStore readStore,
            ChatEventPublisher events,
            OfflineMemberNotifier notifier,
            Clock clock,
            PollStore pollStore
    ) {
        this.messageRepository = messageRepository;
        this.membership = membership;
        this.ruleService = ruleService;
        this.rateLimiter = rateLimiter;
        this.readStore = readStore;
        this.events = events;
        this.notifier = notifier;
        this.clock = clock;
        this.pollStore = pollStore;
    }

    @Autowired(required = false)
    public void setSlowModeTracker(SlowModeTracker slowModeTracker) {
        this.slowModeTracker = slowModeTracker;
    }

    @Autowired(required = false)
    public void setE2eeService(E2eeService e2eeService) {
        this.e2eeService = e2eeService;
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
        ChatAccess access = membership.requireChatAccess(groupId, sender.userId());
        membership.requireCanSendInGroup(access);

        EffectiveChatRules rules = ruleService.getEffectiveRules(sender.orgId(), sender.region());
        if (!rules.chatEnabled()) {
            throw new ChatException(Reason.FORBIDDEN, "Chat is turned off");
        }
        membership.requireCanWriteDirect(groupId, sender.userId(), rules);
        if (body.codePointCount(0, body.length()) > rules.maxMessageLength()) {
            throw new ChatException(Reason.BAD_REQUEST,
                    "Message must be at most " + rules.maxMessageLength() + " characters");
        }

        if (clientMessageId != null) {
            Optional<MessageEntity> stored = findRetry(groupId, sender.userId(), clientMessageId);
            if (stored.isPresent()) {
                return new SendResult(toDtos(List.of(stored.get()), sender.userId()).getFirst(), false);
            }
        }
        MessageEntity answered = replyToId == null ? null : findAnswered(groupId, replyToId);
        requireSlowModeReady(access, groupId, sender.userId());
        if (!rateLimiter.tryAcquire(groupId, sender.userId(), rules.maxMessagesPerMinute())) {
            throw new ChatException(Reason.TOO_MANY_REQUESTS,
                    "You can send " + rules.maxMessagesPerMinute() + " messages a minute; wait a moment");
        }

        MessageEntity message = MessageEntity.reply(groupId, sender.userId(), body, clientMessageId, replyToId, now());
        MessageDto stored;
        try {
            stored = MessageDto.from(messageRepository.saveAndFlush(message),
                    answered == null ? null : QuotedMessage.from(answered), null, null);
        } catch (DataIntegrityViolationException ex) {
            // A retry with the same clientMessageId got in first.
            if (clientMessageId != null) {
                Optional<MessageEntity> first = findRetry(groupId, sender.userId(), clientMessageId);
                if (first.isPresent()) {
                    return new SendResult(toDtos(List.of(first.get()), sender.userId()).getFirst(), false);
                }
            }
            throw ex;
        }
        markOwnMessageRead(stored);
        markSlowModeSent(access, groupId, sender.userId(), stored.createdAt());
        events.publish(ChatEvent.message(stored));
        notifier.messageSent(stored);
        return new SendResult(stored, true);
    }

    /**
     * Stores a {@code PHOTO}, {@code FILE} or {@code VOICE} message pointing at an attachment already uploaded to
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
        ValidatedAttachment spec = validateAttachment(attachment);

        String caption = rawCaption == null ? "" : rawCaption.strip();
        String storedBody = caption.isEmpty() ? null : caption;

        ChatAccess access = membership.requireChatAccess(groupId, sender.userId());
        membership.requireCanSendInGroup(access);
        membership.requireContentAllowed(access, spec.contentKind());
        EffectiveChatRules rules = ruleService.getEffectiveRules(sender.orgId(), sender.region());
        if (!rules.chatEnabled()) {
            throw new ChatException(Reason.FORBIDDEN, "Chat is turned off");
        }
        membership.requireCanWriteDirect(groupId, sender.userId(), rules);
        if (storedBody != null && storedBody.codePointCount(0, storedBody.length()) > rules.maxMessageLength()) {
            throw new ChatException(Reason.BAD_REQUEST,
                    "Caption must be at most " + rules.maxMessageLength() + " characters");
        }

        if (clientMessageId != null) {
            Optional<MessageEntity> stored = findRetry(groupId, sender.userId(), clientMessageId);
            if (stored.isPresent()) {
                return new SendResult(toDtos(List.of(stored.get()), sender.userId()).getFirst(), false);
            }
        }
        Optional<SendResult> existingRef = findCard(sender.userId(), groupId, spec.type(), attachment.attachmentId());
        if (existingRef.isPresent()) {
            return existingRef.get();
        }
        MessageEntity answered = replyToId == null ? null : findAnswered(groupId, replyToId);
        requireSlowModeReady(access, groupId, sender.userId());
        if (!rateLimiter.tryAcquire(groupId, sender.userId(), rules.maxMessagesPerMinute())) {
            throw new ChatException(Reason.TOO_MANY_REQUESTS,
                    "You can send " + rules.maxMessagesPerMinute() + " messages a minute; wait a moment");
        }

        MessageEntity message = MessageEntity.attachment(
                groupId,
                sender.userId(),
                spec.type(),
                storedBody,
                clientMessageId,
                replyToId,
                attachment.attachmentId(),
                spec.fileName(),
                spec.contentType(),
                spec.sizeBytes(),
                spec.durationMs(),
                spec.viewOnce(),
                now()
        );
        MessageDto stored;
        try {
            stored = MessageDto.from(messageRepository.saveAndFlush(message),
                    answered == null ? null : QuotedMessage.from(answered), null, null);
        } catch (DataIntegrityViolationException ex) {
            if (clientMessageId != null) {
                Optional<MessageEntity> first = findRetry(groupId, sender.userId(), clientMessageId);
                if (first.isPresent()) {
                    return new SendResult(toDtos(List.of(first.get()), sender.userId()).getFirst(), false);
                }
            }
            return findCard(sender.userId(), groupId, spec.type(), attachment.attachmentId()).orElseThrow(() -> ex);
        }
        markOwnMessageRead(stored);
        markSlowModeSent(access, groupId, sender.userId(), stored.createdAt());
        events.publish(ChatEvent.message(stored));
        notifier.messageSent(stored);
        return new SendResult(stored, true);
    }

    public static final int MAX_E2EE_CIPHERTEXT_LENGTH = 65_536;

    /**
     * Stores an end-to-end encrypted MLS message (and optional encrypted attachment reference).
     * Rejects any non-blank plaintext {@code body}.
     */
    public SendResult sendEncrypted(CurrentUser sender, UUID groupId, SendMessageRequest request) {
        if (request == null || !Integer.valueOf(1).equals(request.e2eeVersion())) {
            throw new ChatException(Reason.BAD_REQUEST, "Unsupported e2eeVersion");
        }
        if (request.body() != null && !request.body().isBlank()) {
            throw new ChatException(Reason.BAD_REQUEST, "Encrypted messages must not include plaintext body");
        }
        String ciphertext = request.e2eeCiphertext() == null ? "" : request.e2eeCiphertext().strip();
        if (ciphertext.isEmpty() || ciphertext.length() > MAX_E2EE_CIPHERTEXT_LENGTH) {
            throw new ChatException(Reason.BAD_REQUEST, "e2eeCiphertext must be 1 to " + MAX_E2EE_CIPHERTEXT_LENGTH + " characters");
        }
        if (e2eeService != null) {
            e2eeService.requireActiveOwnedDevice(sender.userId(), request.e2eeSenderDeviceId());
        } else if (request.e2eeSenderDeviceId() == null) {
            throw new ChatException(Reason.BAD_REQUEST, "e2eeSenderDeviceId is required");
        }

        ChatAccess access = membership.requireChatAccess(groupId, sender.userId());
        membership.requireCanSendInGroup(access);

        AttachmentRequest att = request.attachment();
        MessageType msgType = MessageType.TEXT;
        UUID attachmentId = null;
        long sizeBytes = 0L;
        Integer durationMs = null;
        boolean viewOnce = false;
        if (att != null) {
            if (att.attachmentId() == null) {
                throw new ChatException(Reason.BAD_REQUEST, "attachmentId is required");
            }
            String rawKind = att.kind() == null ? "" : att.kind().strip().toUpperCase(Locale.ROOT);
            msgType = switch (rawKind) {
                case "IMAGE", "PHOTO" -> {
                    if (!photosOn) throw new ChatException(Reason.NOT_FOUND, "Chat photos are turned off");
                    yield MessageType.PHOTO;
                }
                case "VOICE" -> {
                    if (!voiceOn) throw new ChatException(Reason.NOT_FOUND, "Voice messages are turned off");
                    yield MessageType.VOICE;
                }
                case "FILE" -> {
                    if (!filesOn) throw new ChatException(Reason.NOT_FOUND, "Chat files are turned off");
                    yield MessageType.FILE;
                }
                default -> throw new ChatException(Reason.BAD_REQUEST, "attachment.kind must be IMAGE, PHOTO, FILE, or VOICE");
            };
            durationMs = msgType == MessageType.VOICE ? att.durationMs() : null;
            if (msgType == MessageType.VOICE && (durationMs == null || durationMs < 1 || durationMs > MAX_VOICE_MS)) {
                throw new ChatException(Reason.BAD_REQUEST, "A voice message can be at most 5 minutes long");
            }
            sizeBytes = att.sizeBytes() == null ? 0L : att.sizeBytes();
            if (sizeBytes <= 0L) {
                throw new ChatException(Reason.BAD_REQUEST, "attachment.sizeBytes must be positive");
            }
            viewOnce = Boolean.TRUE.equals(att.viewOnce());
            if (viewOnce && msgType == MessageType.VOICE) {
                throw new ChatException(Reason.BAD_REQUEST, "Only photos and videos can be sent as view once");
            }
            ChatContentKind contentKind = switch (msgType) {
                case PHOTO -> ChatContentKind.MEDIA;
                case VOICE -> ChatContentKind.VOICE;
                default -> ChatContentKind.FILE;
            };
            membership.requireContentAllowed(access, contentKind);
            attachmentId = att.attachmentId();
        }

        EffectiveChatRules rules = ruleService.getEffectiveRules(sender.orgId(), sender.region());
        if (!rules.chatEnabled()) {
            throw new ChatException(Reason.FORBIDDEN, "Chat is turned off");
        }
        membership.requireCanWriteDirect(groupId, sender.userId(), rules);

        if (request.clientMessageId() != null) {
            Optional<MessageEntity> stored = findRetry(groupId, sender.userId(), request.clientMessageId());
            if (stored.isPresent()) {
                return new SendResult(toDtos(List.of(stored.get()), sender.userId()).getFirst(), false);
            }
        }
        MessageEntity answered = request.replyToId() == null ? null : findAnswered(groupId, request.replyToId());
        requireSlowModeReady(access, groupId, sender.userId());
        if (!rateLimiter.tryAcquire(groupId, sender.userId(), rules.maxMessagesPerMinute())) {
            throw new ChatException(Reason.TOO_MANY_REQUESTS,
                    "You can send " + rules.maxMessagesPerMinute() + " messages a minute; wait a moment");
        }

        MessageEntity entity = MessageEntity.encrypted(
                groupId,
                sender.userId(),
                msgType,
                request.clientMessageId(),
                request.replyToId(),
                attachmentId,
                sizeBytes,
                durationMs,
                viewOnce,
                1,
                request.e2eeEpoch(),
                ciphertext,
                request.e2eeSenderDeviceId(),
                now()
        );
        MessageDto stored;
        try {
            stored = MessageDto.from(messageRepository.saveAndFlush(entity),
                    answered == null ? null : QuotedMessage.from(answered), null, null);
        } catch (DataIntegrityViolationException ex) {
            if (request.clientMessageId() != null) {
                Optional<MessageEntity> first = findRetry(groupId, sender.userId(), request.clientMessageId());
                if (first.isPresent()) {
                    return new SendResult(toDtos(List.of(first.get()), sender.userId()).getFirst(), false);
                }
            }
            throw ex;
        }
        markOwnMessageRead(stored);
        markSlowModeSent(access, groupId, sender.userId(), stored.createdAt());
        events.publish(ChatEvent.message(stored));
        notifier.messageSent(stored);
        return new SendResult(stored, true);
    }

    /** Edits an encrypted message by replacing its MLS ciphertext without storing plaintext. */
    public MessageDto editEncrypted(
            CurrentUser sender,
            UUID groupId,
            UUID messageId,
            Integer e2eeVersion,
            Long e2eeEpoch,
            String rawCiphertext,
            UUID senderDeviceId
    ) {
        if (!editEnabled) {
            throw new ChatException(Reason.NOT_FOUND, "Message editing is switched off");
        }
        if (!Integer.valueOf(1).equals(e2eeVersion)) {
            throw new ChatException(Reason.BAD_REQUEST, "Unsupported e2eeVersion");
        }
        String ciphertext = rawCiphertext == null ? "" : rawCiphertext.strip();
        if (ciphertext.isEmpty() || ciphertext.length() > MAX_E2EE_CIPHERTEXT_LENGTH) {
            throw new ChatException(Reason.BAD_REQUEST, "e2eeCiphertext must be 1 to " + MAX_E2EE_CIPHERTEXT_LENGTH + " characters");
        }
        if (e2eeService != null) {
            e2eeService.requireActiveOwnedDevice(sender.userId(), senderDeviceId);
        }
        ChatAccess access = membership.requireChatAccess(groupId, sender.userId());
        membership.requireCanSendInGroup(access);
        EffectiveChatRules rules = ruleService.getEffectiveRules(sender.orgId(), sender.region());
        if (!rules.chatEnabled()) {
            throw new ChatException(Reason.FORBIDDEN, "Chat is turned off");
        }
        membership.requireCanWriteDirect(groupId, sender.userId(), rules);
        MessageEntity message = messageRepository.findByIdAndGroupId(messageId, groupId)
                .orElseThrow(() -> new ChatException(Reason.NOT_FOUND, "There is no such message in this group"));
        if (message.isDeleted()) {
            throw new ChatException(Reason.NOT_FOUND, "There is no such message in this group");
        }
        if (!sender.userId().equals(message.getSenderId())) {
            throw new ChatException(Reason.FORBIDDEN, "You can only edit your own messages");
        }
        message.editEncrypted(1, e2eeEpoch, ciphertext, senderDeviceId, now());
        MessageDto updated = toDtos(List.of(messageRepository.saveAndFlush(message)), sender.userId()).getFirst();
        events.publish(ChatEvent.messageEdited(updated));
        return updated;
    }

    /**
     * Deletes one of the user's own messages (or any non-SYSTEM message when called by the group owner).
     */
    public MessageDto delete(UUID userId, UUID groupId, UUID messageId) {
        ChatAccess access = membership.requireChatAccess(groupId, userId);
        MessageEntity message = messageRepository.findByIdAndGroupId(messageId, groupId)
                .orElseThrow(() -> new ChatException(Reason.NOT_FOUND, "There is no such message in this group"));
        boolean isSender = userId.equals(message.getSenderId());
        if (!isSender && (!access.owner() || message.getType() == MessageType.SYSTEM)) {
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
     * Edits one of the user's own text messages and broadcasts {@code MESSAGE_EDITED}.
     */
    public MessageDto edit(CurrentUser sender, UUID groupId, UUID messageId, String rawBody) {
        if (!editEnabled) {
            throw new ChatException(Reason.NOT_FOUND, "Message editing is switched off");
        }
        String body = rawBody == null ? "" : rawBody.strip();
        if (body.isEmpty()) {
            throw new ChatException(Reason.BAD_REQUEST, "Message must not be empty");
        }
        ChatAccess access = membership.requireChatAccess(groupId, sender.userId());
        membership.requireCanSendInGroup(access);
        EffectiveChatRules rules = ruleService.getEffectiveRules(sender.orgId(), sender.region());
        if (!rules.chatEnabled()) {
            throw new ChatException(Reason.FORBIDDEN, "Chat is turned off");
        }
        membership.requireCanWriteDirect(groupId, sender.userId(), rules);
        if (body.codePointCount(0, body.length()) > rules.maxMessageLength()) {
            throw new ChatException(Reason.BAD_REQUEST,
                    "Message must be at most " + rules.maxMessageLength() + " characters");
        }
        MessageEntity message = messageRepository.findByIdAndGroupId(messageId, groupId)
                .orElseThrow(() -> new ChatException(Reason.NOT_FOUND, "There is no such message in this group"));
        if (message.isDeleted()) {
            throw new ChatException(Reason.NOT_FOUND, "There is no such message in this group");
        }
        if (message.getType() != MessageType.TEXT) {
            throw new ChatException(Reason.BAD_REQUEST, "Only text messages can be edited");
        }
        if (!sender.userId().equals(message.getSenderId())) {
            throw new ChatException(Reason.FORBIDDEN, "You can only edit your own messages");
        }
        message.editBody(body, now());
        MessageDto updated = toDtos(List.of(messageRepository.saveAndFlush(message)), sender.userId()).getFirst();
        events.publish(ChatEvent.messageEdited(updated));
        return updated;
    }

    /**
     * Pins an active message in a group chat (owner/admin only) for {@code duration} and broadcasts
     * {@code MESSAGE_PINNED}. Pinning it again starts the time anew.
     */
    public MessageDto pin(CurrentUser actor, UUID groupId, UUID messageId, PinDuration duration) {
        if (!pinEnabled) {
            throw new ChatException(Reason.NOT_FOUND, "Message pinning is switched off");
        }
        membership.requireAdminOrOwner(groupId, actor.userId());
        EffectiveChatRules rules = ruleService.getEffectiveRules(actor.orgId(), actor.region());
        if (!rules.chatEnabled()) {
            throw new ChatException(Reason.FORBIDDEN, "Chat is turned off");
        }
        membership.requireCanWriteDirect(groupId, actor.userId(), rules);
        MessageEntity message = messageRepository.findByIdAndGroupId(messageId, groupId)
                .orElseThrow(() -> new ChatException(Reason.NOT_FOUND, "There is no such message in this group"));
        if (message.isDeleted()) {
            throw new ChatException(Reason.NOT_FOUND, "There is no such message in this group");
        }
        if (message.getType() == MessageType.SYSTEM) {
            throw new ChatException(Reason.BAD_REQUEST, "System messages cannot be pinned");
        }
        if (message.isAttachmentViewOnce()) {
            throw new ChatException(Reason.BAD_REQUEST, "One-time media cannot be pinned");
        }
        Instant pinnedAt = now();
        message.pin(actor.userId(), pinnedAt, duration.endsAt(pinnedAt));
        MessageDto pinned = toDtos(List.of(messageRepository.saveAndFlush(message)), actor.userId()).getFirst();
        events.publish(ChatEvent.messagePinned(pinned, actor.userId()));
        return pinned;
    }

    /**
     * Unpins a message in a group chat (owner/admin only) and broadcasts {@code MESSAGE_UNPINNED}.
     */
    public MessageDto unpin(CurrentUser actor, UUID groupId, UUID messageId) {
        if (!pinEnabled) {
            throw new ChatException(Reason.NOT_FOUND, "Message pinning is switched off");
        }
        membership.requireAdminOrOwner(groupId, actor.userId());
        EffectiveChatRules rules = ruleService.getEffectiveRules(actor.orgId(), actor.region());
        if (!rules.chatEnabled()) {
            throw new ChatException(Reason.FORBIDDEN, "Chat is turned off");
        }
        membership.requireCanWriteDirect(groupId, actor.userId(), rules);
        MessageEntity message = messageRepository.findByIdAndGroupId(messageId, groupId)
                .orElseThrow(() -> new ChatException(Reason.NOT_FOUND, "There is no such message in this group"));
        if (message.isDeleted()) {
            throw new ChatException(Reason.NOT_FOUND, "There is no such message in this group");
        }
        message.unpin();
        MessageDto unpinned = toDtos(List.of(messageRepository.saveAndFlush(message)), actor.userId()).getFirst();
        events.publish(ChatEvent.messageUnpinned(groupId, messageId, actor.userId(), unpinned));
        return unpinned;
    }

    /**
     * Lists currently pinned messages in {@code groupId}, newest pinned first.
     */
    public List<MessageDto> pinned(UUID userId, UUID groupId) {
        if (!pinEnabled) {
            throw new ChatException(Reason.NOT_FOUND, "Message pinning is switched off");
        }
        membership.requireMember(groupId, userId);
        return toDtos(messageRepository.findPinned(groupId, now()), userId);
    }

    /**
     * Ends the pins whose time is over and broadcasts {@code MESSAGE_UNPINNED} for each, without an
     * acting member. A pin that fails is tried again on the next run.
     */
    public int expirePins() {
        Instant now = now();
        int ended = 0;
        for (UUID messageId : messageRepository.findExpiredPins(now, PageRequest.of(0, MAX_EXPIRED_PINS))) {
            try {
                if (messageRepository.endPin(messageId, now) == 0) {
                    continue;
                }
                ended++;
                messageRepository.findById(messageId).ifPresent(message -> events.publish(ChatEvent.messageUnpinned(
                        message.getGroupId(), messageId, null, toDtos(List.of(message), null).getFirst())));
            } catch (RuntimeException ex) {
                log.warn("Could not end the pin of message {}", messageId, ex);
            }
        }
        return ended;
    }

    /**
     * Forwards an active text message from {@code groupId} to {@code targetGroupId}.
     * Caller must be a member of both groups and chat must be enabled.
     */
    public MessageDto forward(CurrentUser sender, UUID groupId, UUID messageId, UUID targetGroupId) {
        if (!forwardEnabled) {
            throw new ChatException(Reason.NOT_FOUND, "Message forwarding is switched off");
        }
        if (targetGroupId == null) {
            throw new ChatException(Reason.BAD_REQUEST, "targetGroupId is required");
        }
        membership.requireMember(groupId, sender.userId());
        ChatAccess targetAccess = membership.requireChatAccess(targetGroupId, sender.userId());
        membership.requireCanSendInGroup(targetAccess);
        EffectiveChatRules rules = ruleService.getEffectiveRules(sender.orgId(), sender.region());
        if (!rules.chatEnabled()) {
            throw new ChatException(Reason.FORBIDDEN, "Chat is turned off");
        }
        membership.requireCanWriteDirect(targetGroupId, sender.userId(), rules);
        MessageEntity source = messageRepository.findByIdAndGroupId(messageId, groupId)
                .orElseThrow(() -> new ChatException(Reason.NOT_FOUND, "There is no such message in this group"));
        if (source.isEncrypted()) {
            throw new ChatException(Reason.BAD_REQUEST, "Encrypted messages must be re-encrypted by the client before forwarding");
        }
        if (source.isDeleted() || source.getType() != MessageType.TEXT || source.getBody() == null) {
            throw new ChatException(Reason.BAD_REQUEST, "Only active text messages can be forwarded");
        }
        if (source.getBody().codePointCount(0, source.getBody().length()) > rules.maxMessageLength()) {
            throw new ChatException(Reason.BAD_REQUEST,
                    "Message must be at most " + rules.maxMessageLength() + " characters");
        }
        requireSlowModeReady(targetAccess, targetGroupId, sender.userId());
        if (!rateLimiter.tryAcquire(targetGroupId, sender.userId(), rules.maxMessagesPerMinute())) {
            throw new ChatException(Reason.TOO_MANY_REQUESTS,
                    "You can send " + rules.maxMessagesPerMinute() + " messages a minute; wait a moment");
        }
        MessageEntity copy = MessageEntity.forwarded(
                targetGroupId, sender.userId(), source.getBody(), groupId, messageId, now());
        MessageDto stored = MessageDto.from(messageRepository.saveAndFlush(copy));
        markOwnMessageRead(stored);
        markSlowModeSent(targetAccess, targetGroupId, sender.userId(), stored.createdAt());
        events.publish(ChatEvent.message(stored));
        notifier.messageSent(stored);
        return stored;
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
     * Stores a call between two people that is over, as a message from its caller, and publishes it.
     * There is one per call, so posting it again returns the first. Nobody is notified: Call Service
     * tells about missed calls itself.
     */
    public MessageDto postCall(UUID conversationId, UUID callerId, UUID callId, CallInfo call, String text) {
        Optional<SendResult> posted = findCard(callerId, conversationId, MessageType.CALL, callId);
        if (posted.isPresent()) {
            return posted.get().message();
        }
        MessageDto stored;
        try {
            stored = MessageDto.from(messageRepository.saveAndFlush(
                    MessageEntity.call(conversationId, callerId, callId, call, text, now())));
        } catch (DataIntegrityViolationException ex) {
            // The same call got in first.
            return findCard(callerId, conversationId, MessageType.CALL, callId).orElseThrow(() -> ex).message();
        }
        events.publish(ChatEvent.message(stored));
        return stored;
    }

    /** Has the members who have the chat open load their cards of {@code type} again. */
    public void cardsChanged(UUID conversationId, MessageType type) {
        events.publish(ChatEvent.cardsChanged(conversationId, type));
    }

    /**
     * Stores a card about {@code referenceId}, something of {@code senderId} in the service that
     * owns {@code type}, publishes it and notifies the members who are away. There is one card per thing
     * and conversation, so posting it again returns the first one, even if it was deleted since.
     *
     * @param orgId          of the sender, for the chat rules; null or empty if none, as is region
     * @param conversationId for a group conversation, the group's ID
     * @throws ChatException BAD_REQUEST for a type that is not a card, or a preview that is empty or
     *                       over {@value #MAX_CARD_PREVIEW_LENGTH} characters, FORBIDDEN for a
     *                       non-member or when chat is off, TOO_MANY_REQUESTS for an attachment past
     *                       R-CHAT-3, UNAVAILABLE when Group Service cannot answer
     */
    public SendResult postCard(
            UUID senderId,
            String orgId,
            String region,
            UUID conversationId,
            MessageType type,
            UUID referenceId,
            String rawPreview
    ) {
        if (!type.isCard()) {
            throw new ChatException(Reason.BAD_REQUEST, type + " messages are not cards");
        }
        String preview = rawPreview == null ? "" : rawPreview.strip();
        if (preview.isEmpty() || preview.codePointCount(0, preview.length()) > MAX_CARD_PREVIEW_LENGTH) {
            throw new ChatException(Reason.BAD_REQUEST,
                    "Preview must be 1 to " + MAX_CARD_PREVIEW_LENGTH + " characters");
        }
        membership.requireMember(conversationId, senderId);
        if (!directCards && membership.isDirect(conversationId)
                && (type == MessageType.EXPENSE || type == MessageType.EVENT || type == MessageType.PAYMENT)) {
            throw new ChatException(Reason.FORBIDDEN, type + " cards are not available in direct chats");
        }

        Optional<SendResult> posted = findCard(senderId, conversationId, type, referenceId);
        if (posted.isPresent()) {
            return posted.get();
        }
        EffectiveChatRules rules = ruleService.getEffectiveRules(orgId, region);
        if (!rules.chatEnabled()) {
            throw new ChatException(Reason.FORBIDDEN, "Chat is turned off");
        }
        membership.requireCanWriteDirect(conversationId, senderId, rules);
        if (type.isAttachment()
                && !rateLimiter.tryAcquire(conversationId, senderId, rules.maxMessagesPerMinute())) {
            throw new ChatException(Reason.TOO_MANY_REQUESTS,
                    "You can send " + rules.maxMessagesPerMinute() + " messages a minute; wait a moment");
        }

        MessageDto stored;
        try {
            stored = MessageDto.from(messageRepository.saveAndFlush(MessageEntity.card(
                    conversationId, senderId, type, referenceId, preview, now())));
        } catch (DataIntegrityViolationException ex) {
            // The same card got in first.
            return findCard(senderId, conversationId, type, referenceId).orElseThrow(() -> ex);
        }
        markOwnMessageRead(stored);
        events.publish(ChatEvent.message(stored));
        notifier.messageSent(stored);
        return new SendResult(stored, true);
    }

    private Optional<SendResult> findCard(UUID viewerId, UUID groupId, MessageType type, UUID referenceId) {
        return messageRepository.findByGroupIdAndTypeAndReferenceId(groupId, type, referenceId)
                .map(card -> new SendResult(toDtos(List.of(card), viewerId).getFirst(), false));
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
        int size = pageSize(limit);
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
        List<MessageDto> items = toDtos(newestFirst.subList(0, Math.min(size, newestFirst.size())), userId);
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
        int size = pageSize(limit);
        membership.requireMember(groupId, userId);
        Instant beforeTime = beforeTime(groupId, before);
        UUID beforeId = before == null ? groupId : before;
        // Taken literally: "50%" finds "50%", not everything after 50.
        String pattern = "%" + query.toLowerCase(Locale.ROOT).replaceAll("([!%_])", "!$1") + "%";
        return searchPage(messageRepository.search(groupId, pattern, beforeTime, beforeId,
                PageRequest.of(0, size + 1)), size, userId);
    }

    /**
     * Up to {@code limit} messages of the group with a photo ({@code MEDIA}), a file ({@code FILES}) or a
     * web address ({@code LINKS}), newest first. With {@code before}, only those older than that message.
     *
     * @throws ChatException as {@link #search}; NOT_FOUND when the lists are switched off
     */
    public MessageSearchResponse shared(UUID userId, UUID groupId, String rawKind, UUID before, Integer limit) {
        if (!sharedOn) {
            throw new ChatException(Reason.NOT_FOUND, "Shared media is switched off");
        }
        SharedKind kind = SharedKind.of(rawKind);
        int size = pageSize(limit);
        membership.requireMember(groupId, userId);
        Instant beforeTime = beforeTime(groupId, before);
        UUID beforeId = before == null ? groupId : before;
        PageRequest page = PageRequest.of(0, size + 1);
        return searchPage(switch (kind) {
            case MEDIA -> messageRepository.findShared(groupId, List.of(MessageType.PHOTO), beforeTime, beforeId, page);
            case FILES -> messageRepository.findShared(groupId, List.of(MessageType.FILE), beforeTime, beforeId, page);
            case AUDIO -> messageRepository.findSharedAudio(groupId, beforeTime, beforeId, page);
            case LINKS -> messageRepository.search(groupId, "%http%://_%", beforeTime, beforeId, page);
        }, size, userId);
    }

    private static int pageSize(Integer limit) {
        int size = limit == null ? DEFAULT_PAGE_SIZE : limit;
        if (size < 1 || size > MAX_PAGE_SIZE) {
            throw new ChatException(Reason.BAD_REQUEST, "limit must be between 1 and " + MAX_PAGE_SIZE);
        }
        return size;
    }

    private Instant beforeTime(UUID groupId, UUID before) {
        return before == null ? END_OF_TIME : messageRepository.findByIdAndGroupId(before, groupId)
                .orElseThrow(() -> new ChatException(Reason.BAD_REQUEST, "before is not a message of this group"))
                .getCreatedAt();
    }

    /** @param found one more than fits when there are older ones */
    private MessageSearchResponse searchPage(List<MessageEntity> found, int size, UUID userId) {
        boolean hasMore = found.size() > size;
        List<MessageDto> items = toDtos(found.subList(0, Math.min(size, found.size())), userId);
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

    /**
     * Marks a one-time photo or video message as opened by {@code userId}. Idempotent so retries
     * after the bytes were already read from Media Service return 200.
     */
    public ViewOnceOpenResponse openViewOnce(UUID userId, UUID groupId, UUID messageId) {
        membership.requireMember(groupId, userId);
        MessageEntity message = messageRepository.findByIdAndGroupId(messageId, groupId)
                .orElseThrow(() -> new ChatException(Reason.NOT_FOUND, "There is no such message in this group"));
        if (message.isDeleted()) {
            throw new ChatException(Reason.NOT_FOUND, "There is no such message in this group");
        }
        if (!message.isAttachmentViewOnce()) {
            throw new ChatException(Reason.BAD_REQUEST, "This message is not one-time media");
        }
        if (userId.equals(message.getSenderId())) {
            throw new ChatException(Reason.FORBIDDEN, "The sender cannot open their own one-time media");
        }
        Instant openedAt = now();
        int inserted = messageRepository.recordViewOnceOpen(messageId, userId, openedAt);
        if (inserted > 0) {
            events.publish(ChatEvent.viewOnceOpened(groupId, messageId, userId, openedAt));
        }
        return new ViewOnceOpenResponse(messageId, message.getAttachmentId(), true, openedAt);
    }

    public record ViewOnceOpenResponse(UUID messageId, UUID attachmentId, boolean opened, Instant openedAt) {
    }

    /** With the messages they answer, reactions, poll data, and viewer view-once state. In the same order. */
    private List<MessageDto> toDtos(List<MessageEntity> messages, UUID viewerUserId) {
        Set<UUID> answeredIds = messages.stream()
                .filter(message -> replies && !message.isDeleted() && message.getReplyToId() != null)
                .map(MessageEntity::getReplyToId)
                .collect(Collectors.toSet());
        Map<UUID, QuotedMessage> answered = answeredIds.isEmpty()
                ? Map.of()
                : messageRepository.findAllById(answeredIds).stream()
                        .collect(Collectors.toMap(MessageEntity::getId, QuotedMessage::from));
        Map<UUID, List<ReactionDto>> reactionsById = reactionsOf(messages);
        Map<UUID, PollDto> pollsById = pollsOf(messages, viewerUserId);
        Set<UUID> openedViewOnce = viewOnceOpenedBy(messages, viewerUserId);
        List<MessageDto> items = new ArrayList<>(messages.size());
        for (MessageEntity message : messages) {
            UUID replyToId = message.getReplyToId();
            boolean viewedByMe = openedViewOnce.contains(message.getId());
            items.add(MessageDto.from(message, replyToId == null ? null : answered.get(replyToId),
                    reactionsById.get(message.getId()), pollsById.get(message.getId()), viewedByMe));
        }
        return items;
    }

    private Set<UUID> viewOnceOpenedBy(List<MessageEntity> messages, UUID viewerUserId) {
        if (viewerUserId == null || messages.isEmpty()) {
            return Set.of();
        }
        List<UUID> viewOnceIds = messages.stream()
                .filter(message -> !message.isDeleted() && message.isAttachmentViewOnce())
                .map(MessageEntity::getId)
                .toList();
        if (viewOnceIds.isEmpty()) {
            return Set.of();
        }
        return Set.copyOf(messageRepository.findViewOnceOpenedByUser(viewerUserId, viewOnceIds));
    }

    private Map<UUID, PollDto> pollsOf(List<MessageEntity> messages, UUID viewerUserId) {
        if (pollStore == null || messages.isEmpty()) {
            return Map.of();
        }
        List<UUID> pollIds = messages.stream()
                .filter(message -> message.getType() == MessageType.POLL && !message.isDeleted())
                .map(MessageEntity::getId)
                .toList();
        return pollIds.isEmpty() ? Map.of() : pollStore.findByMessageIds(pollIds, viewerUserId);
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

    /** Releases a previously queued slow-mode message once its cooldown expires. */
    public MessageDto releaseQueuedMessage(
            UUID groupId,
            UUID senderId,
            String rawBody,
            UUID replyToId,
            AttachmentRequest attachment,
            int maxMessagesPerMinute
    ) {
        return releaseQueuedMessage(groupId, senderId, rawBody, replyToId, attachment,
                null, null, null, null, maxMessagesPerMinute);
    }

    /** Releases a previously queued plaintext or E2EE slow-mode message once its cooldown expires. */
    public MessageDto releaseQueuedMessage(
            UUID groupId,
            UUID senderId,
            String rawBody,
            UUID replyToId,
            AttachmentRequest attachment,
            Integer e2eeVersion,
            Long e2eeEpoch,
            String e2eeCiphertext,
            UUID e2eeSenderDeviceId,
            int maxMessagesPerMinute
    ) {
        MessageEntity answered = replyToId == null ? null : findAnswered(groupId, replyToId);
        if (!rateLimiter.tryAcquire(groupId, senderId, maxMessagesPerMinute)) {
            throw new ChatException(Reason.TOO_MANY_REQUESTS,
                    "You can send " + maxMessagesPerMinute + " messages a minute; wait a moment");
        }
        Instant timestamp = now();
        MessageEntity entity;
        if (e2eeVersion != null) {
            MessageType type = MessageType.TEXT;
            UUID attachmentId = null;
            long sizeBytes = 0L;
            Integer durationMs = null;
            boolean viewOnce = false;
            if (attachment != null) {
                if (attachment.attachmentId() == null) {
                    throw new ChatException(Reason.BAD_REQUEST, "attachmentId is required");
                }
                String rawKind = attachment.kind() == null ? "" : attachment.kind().strip().toUpperCase(Locale.ROOT);
                type = switch (rawKind) {
                    case "IMAGE", "PHOTO" -> MessageType.PHOTO;
                    case "VOICE" -> MessageType.VOICE;
                    case "FILE" -> MessageType.FILE;
                    default -> throw new ChatException(Reason.BAD_REQUEST, "attachment.kind must be IMAGE, PHOTO, FILE, or VOICE");
                };
                durationMs = type == MessageType.VOICE ? attachment.durationMs() : null;
                sizeBytes = attachment.sizeBytes() == null ? 0L : attachment.sizeBytes();
                viewOnce = Boolean.TRUE.equals(attachment.viewOnce()) && type != MessageType.VOICE;
                attachmentId = attachment.attachmentId();
            }
            entity = MessageEntity.encrypted(
                    groupId, senderId, type, null, replyToId, attachmentId, sizeBytes, durationMs,
                    viewOnce, e2eeVersion, e2eeEpoch, e2eeCiphertext, e2eeSenderDeviceId, timestamp
            );
        } else if (attachment != null) {
            ValidatedAttachment spec = validateAttachment(attachment);
            String caption = rawBody == null ? "" : rawBody.strip();
            String storedCaption = caption.isEmpty() ? null : caption;
            entity = MessageEntity.attachment(
                    groupId,
                    senderId,
                    spec.type(),
                    storedCaption,
                    null,
                    replyToId,
                    attachment.attachmentId(),
                    spec.fileName(),
                    spec.contentType(),
                    spec.sizeBytes(),
                    spec.durationMs(),
                    spec.viewOnce(),
                    timestamp
            );
        } else {
            String body = rawBody == null ? "" : rawBody.strip();
            if (body.isEmpty()) {
                throw new ChatException(Reason.BAD_REQUEST, "Message must not be empty");
            }
            entity = MessageEntity.reply(groupId, senderId, body, null, replyToId, timestamp);
        }
        MessageDto stored = MessageDto.from(
                messageRepository.saveAndFlush(entity),
                answered == null ? null : QuotedMessage.from(answered),
                null,
                null
        );
        markOwnMessageRead(stored);
        events.publish(ChatEvent.message(stored));
        notifier.messageSent(stored);
        return stored;
    }

    public void validateReplyTarget(UUID groupId, UUID replyToId) {
        if (replyToId != null) {
            findAnswered(groupId, replyToId);
        }
    }

    public ValidatedAttachment validateAttachment(AttachmentRequest attachment) {
        if (attachment == null || attachment.attachmentId() == null) {
            throw new ChatException(Reason.BAD_REQUEST, "attachmentId is required");
        }
        String rawKind = attachment.kind() == null ? "" : attachment.kind().strip().toUpperCase(Locale.ROOT);
        MessageType type;
        if ("IMAGE".equals(rawKind) || "PHOTO".equals(rawKind)) {
            if (!photosOn) {
                throw new ChatException(Reason.NOT_FOUND, "Chat photos are turned off");
            }
            type = MessageType.PHOTO;
        } else if ("FILE".equals(rawKind)) {
            if (!filesOn) {
                throw new ChatException(Reason.NOT_FOUND, "Chat files are turned off");
            }
            type = MessageType.FILE;
        } else if ("VOICE".equals(rawKind)) {
            if (!voiceOn) {
                throw new ChatException(Reason.NOT_FOUND, "Voice messages are turned off");
            }
            type = MessageType.VOICE;
        } else {
            throw new ChatException(Reason.BAD_REQUEST, "attachment.kind must be IMAGE, PHOTO, FILE, or VOICE");
        }
        Integer durationMs = type == MessageType.VOICE ? attachment.durationMs() : null;
        if (type == MessageType.VOICE && (durationMs == null || durationMs < 1 || durationMs > MAX_VOICE_MS)) {
            throw new ChatException(Reason.BAD_REQUEST, "A voice message can be at most 5 minutes long");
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
        ChatContentKind contentKind;
        String lowerContentType = contentType.toLowerCase(Locale.ROOT);
        int semi = lowerContentType.indexOf(';');
        String baseContentType = (semi >= 0 ? lowerContentType.substring(0, semi) : lowerContentType).strip();
        String lowerFileName = fileName.toLowerCase(Locale.ROOT);
        if (type == MessageType.PHOTO
                || (type == MessageType.FILE && baseContentType.startsWith("video/"))) {
            contentKind = ChatContentKind.MEDIA;
        } else if (type == MessageType.VOICE) {
            contentKind = ChatContentKind.VOICE;
        } else {
            contentKind = ChatContentKind.FILE;
        }
        boolean viewOnce = Boolean.TRUE.equals(attachment.viewOnce());
        if (viewOnce) {
            boolean supportedVideo = type == MessageType.FILE
                    && ("video/mp4".equals(baseContentType)
                            || "video/webm".equals(baseContentType)
                            || lowerFileName.endsWith(".mp4")
                            || lowerFileName.endsWith(".webm"));
            if (type != MessageType.PHOTO && !supportedVideo) {
                throw new ChatException(Reason.BAD_REQUEST, "Only photos and videos can be sent as view once");
            }
        }
        return new ValidatedAttachment(type, contentKind, fileName, contentType, sizeBytes, durationMs, viewOnce);
    }

    public record ValidatedAttachment(
            MessageType type,
            ChatContentKind contentKind,
            String fileName,
            String contentType,
            long sizeBytes,
            Integer durationMs,
            boolean viewOnce
    ) {
        public ValidatedAttachment(
                MessageType type,
                ChatContentKind contentKind,
                String fileName,
                String contentType,
                long sizeBytes,
                Integer durationMs
        ) {
            this(type, contentKind, fileName, contentType, sizeBytes, durationMs, false);
        }
    }

    private void requireSlowModeReady(ChatAccess access, UUID groupId, UUID userId) {
        if (access.directConversation() || access.owner() || access.slowModeSeconds() <= 0 || slowModeTracker == null) {
            return;
        }
        long waitSeconds = slowModeTracker.remainingSeconds(groupId, userId, access.slowModeSeconds());
        if (waitSeconds > 0L) {
            throw new ChatException(Reason.TOO_MANY_REQUESTS,
                    "Slow mode is active: wait " + waitSeconds + "s before sending another message");
        }
    }

    private void markSlowModeSent(ChatAccess access, UUID groupId, UUID userId, Instant sentAt) {
        if (access.directConversation() || access.owner() || access.slowModeSeconds() <= 0 || slowModeTracker == null) {
            return;
        }
        slowModeTracker.markSent(groupId, userId, sentAt, access.slowModeSeconds());
    }

    /** Microseconds, as PostgreSQL stores them, so the history cursor compares what was stored. */
    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }
}
