package com.circleup.chat.polls;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.live.ChatEvent;
import com.circleup.chat.live.ChatEventPublisher;
import com.circleup.chat.membership.ChatAccess;
import com.circleup.chat.membership.ChatContentKind;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageEntity;
import com.circleup.chat.messages.MessageRepository;
import com.circleup.chat.messages.MessageType;
import com.circleup.chat.messages.SendRateLimiter;
import com.circleup.chat.messages.SendResult;
import com.circleup.chat.notify.OfflineMemberNotifier;
import com.circleup.chat.polls.PollStore.VoteOutcome;
import com.circleup.chat.reads.ChatReadStore;
import com.circleup.chat.rules.ChatRuleService;
import com.circleup.chat.rules.EffectiveChatRules;
import com.circleup.chat.slowmode.SlowModeTracker;
import com.circleup.common.security.CurrentUser;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Creates chat polls and handles live single/multi-choice votes within group chats.
 */
@Service
public class PollService {

    public static final int MIN_OPTIONS = 2;
    public static final int MAX_OPTIONS = 10;
    public static final int MAX_QUESTION_LENGTH = 280;
    public static final int MAX_OPTION_LENGTH = 160;

    private static final Logger log = LoggerFactory.getLogger(PollService.class);

    private final MessageRepository messages;
    private final PollStore pollStore;
    private final MembershipGuard membership;
    private final ChatRuleService ruleService;
    private final SendRateLimiter rateLimiter;
    private final ChatReadStore readStore;
    private final ChatEventPublisher events;
    private final OfflineMemberNotifier notifier;
    private final Clock clock;
    private SlowModeTracker slowModeTracker;

    @Value("${FEATURE_DIRECT_CARDS:true}")
    private boolean directCards = true;
    @Value("${FEATURE_POLLS:true}")
    private boolean enabled = true;

    public PollService(
            MessageRepository messages,
            PollStore pollStore,
            MembershipGuard membership,
            ChatRuleService ruleService,
            SendRateLimiter rateLimiter,
            ChatReadStore readStore,
            ChatEventPublisher events,
            OfflineMemberNotifier notifier,
            Clock clock
    ) {
        this.messages = messages;
        this.pollStore = pollStore;
        this.membership = membership;
        this.ruleService = ruleService;
        this.rateLimiter = rateLimiter;
        this.readStore = readStore;
        this.events = events;
        this.notifier = notifier;
        this.clock = clock;
    }

    @Autowired(required = false)
    public void setSlowModeTracker(SlowModeTracker slowModeTracker) {
        this.slowModeTracker = slowModeTracker;
    }

    @Transactional
    public SendResult create(CurrentUser sender, UUID groupId, CreatePollRequest request) {
        if (!enabled) {
            throw new ChatException(Reason.NOT_FOUND, "Polls are switched off");
        }
        if (request == null) {
            throw new ChatException(Reason.BAD_REQUEST, "Poll request is required");
        }
        String question = normalizeQuestion(request.question());
        List<String> options = normalizeOptions(request.options());
        boolean allowMultiple = Boolean.TRUE.equals(request.allowMultiple());

        ChatAccess access = membership.requireChatAccess(groupId, sender.userId());
        if (!directCards && membership.isDirect(groupId)) {
            throw new ChatException(Reason.BAD_REQUEST, "Polls are not available in direct chats");
        }
        membership.requireCanSendInGroup(access);
        membership.requireContentAllowed(access, ChatContentKind.POLL);
        EffectiveChatRules rules = requireCanWrite(sender, groupId);

        UUID clientMessageId = request.clientMessageId();
        if (clientMessageId != null) {
            Optional<MessageEntity> existing = messages.findByGroupIdAndSenderIdAndClientMessageId(
                    groupId, sender.userId(), clientMessageId);
            if (existing.isPresent()) {
                PollDto poll = pollStore.findOne(existing.get().getId(), sender.userId()).orElse(null);
                return new SendResult(MessageDto.from(existing.get(), null, null, poll), false);
            }
        }

        if (!access.directConversation() && !access.owner() && access.slowModeSeconds() > 0 && slowModeTracker != null) {
            long waitSeconds = slowModeTracker.remainingSeconds(groupId, sender.userId(), access.slowModeSeconds());
            if (waitSeconds > 0L) {
                throw new ChatException(Reason.TOO_MANY_REQUESTS,
                        "Slow mode is active: wait " + waitSeconds + "s before creating another poll");
            }
        }

        if (!rateLimiter.tryAcquire(groupId, sender.userId(), rules.maxMessagesPerMinute())) {
            throw new ChatException(Reason.TOO_MANY_REQUESTS,
                    "You can send " + rules.maxMessagesPerMinute() + " messages a minute; wait a moment");
        }

        Instant timestamp = now();
        MessageEntity saved;
        try {
            saved = messages.saveAndFlush(MessageEntity.poll(
                    groupId, sender.userId(), question, clientMessageId, timestamp));
        } catch (DataIntegrityViolationException ex) {
            if (clientMessageId != null) {
                Optional<MessageEntity> existing = messages.findByGroupIdAndSenderIdAndClientMessageId(
                        groupId, sender.userId(), clientMessageId);
                if (existing.isPresent()) {
                    PollDto poll = pollStore.findOne(existing.get().getId(), sender.userId()).orElse(null);
                    return new SendResult(MessageDto.from(existing.get(), null, null, poll), false);
                }
            }
            throw ex;
        }

        PollDto poll = pollStore.create(saved.getId(), sender.userId(), question, allowMultiple, options, timestamp);
        MessageDto dto = MessageDto.from(saved, null, null, poll);
        markOwnMessageRead(dto);
        if (!access.directConversation() && !access.owner() && access.slowModeSeconds() > 0 && slowModeTracker != null) {
            slowModeTracker.markSent(groupId, sender.userId(), dto.createdAt(), access.slowModeSeconds());
        }
        events.publish(ChatEvent.message(dto));
        notifier.messageSent(dto);
        return new SendResult(dto, true);
    }

    @Transactional
    public PollDto vote(CurrentUser user, UUID groupId, UUID messageId, VotePollRequest request) {
        if (request == null) {
            throw new ChatException(Reason.BAD_REQUEST, "Vote request is required");
        }
        checkActivePoll(user, groupId, messageId);
        VoteOutcome outcome = pollStore.applyVote(
                messageId, user.userId(), request.optionId(), request.optionIds(), now());
        events.publish(ChatEvent.pollUpdated(
                groupId, messageId, user.userId(), outcome.poll().forBroadcast(), outcome.selectedOptionIds()));
        return outcome.poll();
    }

    @Transactional
    public PollDto removeVote(CurrentUser user, UUID groupId, UUID messageId) {
        checkActivePoll(user, groupId, messageId);
        VoteOutcome outcome = pollStore.removeVotes(messageId, user.userId());
        events.publish(ChatEvent.pollUpdated(
                groupId, messageId, user.userId(), outcome.poll().forBroadcast(), outcome.selectedOptionIds()));
        return outcome.poll();
    }

    private void checkActivePoll(CurrentUser user, UUID groupId, UUID messageId) {
        if (!enabled) {
            throw new ChatException(Reason.NOT_FOUND, "Polls are switched off");
        }
        ChatAccess access = membership.requireChatAccess(groupId, user.userId());
        membership.requireNotMutedOrFrozen(access);
        requireCanWrite(user, groupId);
        messages.findByIdAndGroupId(messageId, groupId)
                .filter(message -> message.getType() == MessageType.POLL)
                .filter(message -> !message.isDeleted())
                .orElseThrow(() -> new ChatException(Reason.NOT_FOUND, "There is no such poll in this group"));
    }

    private EffectiveChatRules requireCanWrite(CurrentUser user, UUID groupId) {
        EffectiveChatRules rules = ruleService.getEffectiveRules(user.orgId(), user.region());
        if (!rules.chatEnabled()) {
            throw new ChatException(Reason.FORBIDDEN, "Chat is turned off");
        }
        membership.requireCanWriteDirect(groupId, user.userId(), rules);
        return rules;
    }

    private static String normalizeQuestion(String rawQuestion) {
        String question = rawQuestion == null ? "" : rawQuestion.strip();
        if (question.isEmpty()) {
            throw new ChatException(Reason.BAD_REQUEST, "Poll question must not be empty");
        }
        if (question.codePointCount(0, question.length()) > MAX_QUESTION_LENGTH) {
            throw new ChatException(Reason.BAD_REQUEST,
                    "Poll question must be at most " + MAX_QUESTION_LENGTH + " characters");
        }
        return question;
    }

    private static List<String> normalizeOptions(List<String> rawOptions) {
        if (rawOptions == null || rawOptions.size() < MIN_OPTIONS || rawOptions.size() > MAX_OPTIONS) {
            throw new ChatException(Reason.BAD_REQUEST,
                    "Poll must have between " + MIN_OPTIONS + " and " + MAX_OPTIONS + " options");
        }
        List<String> cleaned = new ArrayList<>(rawOptions.size());
        for (String raw : rawOptions) {
            String label = raw == null ? "" : raw.strip();
            if (label.isEmpty()) {
                throw new ChatException(Reason.BAD_REQUEST, "Poll option label must not be empty");
            }
            if (label.codePointCount(0, label.length()) > MAX_OPTION_LENGTH) {
                throw new ChatException(Reason.BAD_REQUEST,
                        "Poll option must be at most " + MAX_OPTION_LENGTH + " characters");
            }
            cleaned.add(label);
        }
        return List.copyOf(cleaned);
    }

    private void markOwnMessageRead(MessageDto message) {
        try {
            readStore.advance(message.groupId(), message.senderId(), message.messageId(), message.createdAt(), now());
            notifier.chatRead(message.groupId(), message.senderId());
        } catch (RuntimeException ex) {
            log.warn("Could not move the read position of the sender of poll {}", message.messageId(), ex);
        }
    }

    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }
}
