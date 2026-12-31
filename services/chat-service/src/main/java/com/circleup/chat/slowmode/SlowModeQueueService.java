package com.circleup.chat.slowmode;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.live.ChatEvent;
import com.circleup.chat.live.ChatEventPublisher;
import com.circleup.chat.membership.ChatAccess;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.messages.AttachmentRequest;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.messages.MessageService.ValidatedAttachment;
import com.circleup.chat.rules.ChatRuleService;
import com.circleup.chat.rules.EffectiveChatRules;
import com.circleup.common.security.CurrentUser;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionOperations;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Manages per-member slow-mode message stacks (#13), releasing queued messages one by one in FIFO
 * order as each cooldown slot opens and cancelling stale items if permissions change.
 */
@Service
public class SlowModeQueueService {

    public static final int MAX_STACK_PER_USER_GROUP = 10;
    private static final Logger log = LoggerFactory.getLogger(SlowModeQueueService.class);

    private final SlowModeQueueRepository queueRepository;
    private final SlowModeTracker slowModeTracker;
    private final MembershipGuard membership;
    private final ChatRuleService ruleService;
    private final MessageService messageService;
    private final ChatEventPublisher events;
    private final TransactionOperations transactionOperations;
    private final Clock clock;

    @Autowired
    public SlowModeQueueService(
            SlowModeQueueRepository queueRepository,
            SlowModeTracker slowModeTracker,
            MembershipGuard membership,
            ChatRuleService ruleService,
            MessageService messageService,
            ChatEventPublisher events,
            PlatformTransactionManager transactionManager,
            Clock clock
    ) {
        this(
                queueRepository,
                slowModeTracker,
                membership,
                ruleService,
                messageService,
                events,
                new TransactionTemplate(transactionManager),
                clock
        );
    }

    public SlowModeQueueService(
            SlowModeQueueRepository queueRepository,
            SlowModeTracker slowModeTracker,
            MembershipGuard membership,
            ChatRuleService ruleService,
            MessageService messageService,
            ChatEventPublisher events,
            TransactionOperations transactionOperations,
            Clock clock
    ) {
        this.queueRepository = queueRepository;
        this.slowModeTracker = slowModeTracker;
        this.membership = membership;
        this.ruleService = ruleService;
        this.messageService = messageService;
        this.events = events;
        this.transactionOperations = transactionOperations;
        this.clock = clock;
    }

    public ChatAccessResponse getAccess(CurrentUser user, UUID groupId) {
        ChatAccess access = membership.requireChatAccess(groupId, user.userId());
        EffectiveChatRules rules = ruleService.getEffectiveRules(user.orgId(), user.region());
        boolean directOk = !access.directConversation()
                || (rules.directMessagesEnabled() && !membership.isDirectBlocked(groupId));
        boolean canSend = rules.chatEnabled() && directOk && access.canSendMessages();
        int effectiveSlow = (!access.directConversation() && !access.owner()) ? access.slowModeSeconds() : 0;
        Instant nextAllowed = (canSend && effectiveSlow > 0)
                ? slowModeTracker.nextAllowedAt(groupId, user.userId(), effectiveSlow).orElse(null)
                : null;
        long remainingSeconds = (canSend && effectiveSlow > 0)
                ? slowModeTracker.remainingSeconds(groupId, user.userId(), effectiveSlow)
                : 0L;
        List<SlowModeQueueDto> queued = access.directConversation()
                ? List.of()
                : toDtos(queueRepository.findByGroupIdAndSenderIdAndStatusOrderByScheduledReleaseAtAscCreatedAtAsc(
                        groupId, user.userId(), SlowModeQueueStatus.PENDING));

        return new ChatAccessResponse(
                groupId,
                access.owner(),
                access.role(),
                access.chatMuted(),
                access.mutedUntil(),
                access.sendMessagesMode(),
                access.allowMemberMedia(),
                access.allowMemberFiles(),
                access.allowMemberVoice(),
                access.allowMemberPolls(),
                access.slowModeSeconds(),
                canSend,
                nextAllowed,
                remainingSeconds,
                access.frozen(),
                queued
        );
    }

    public List<SlowModeQueueDto> listQueued(UUID userId, UUID groupId) {
        membership.requireMember(groupId, userId);
        return toDtos(queueRepository.findByGroupIdAndSenderIdAndStatusOrderByScheduledReleaseAtAscCreatedAtAsc(
                groupId, userId, SlowModeQueueStatus.PENDING));
    }

    public SlowModeQueueDto enqueue(CurrentUser sender, UUID groupId, EnqueueMessageRequest request) {
        if (request == null) {
            throw new ChatException(Reason.BAD_REQUEST, "Message request is required");
        }
        String rawBody = request.body() == null ? "" : request.body().strip();
        boolean isEncrypted = request.e2eeVersion() != null;
        if (isEncrypted && !rawBody.isEmpty()) {
            throw new ChatException(Reason.BAD_REQUEST, "Encrypted messages must not include plaintext body");
        }
        if (isEncrypted && (!Integer.valueOf(1).equals(request.e2eeVersion())
                || request.e2eeCiphertext() == null || request.e2eeCiphertext().isBlank())) {
            throw new ChatException(Reason.BAD_REQUEST, "Valid encrypted payload is required");
        }
        String storedBody = isEncrypted || rawBody.isEmpty() ? null : rawBody;
        AttachmentRequest attachment = request.attachment();
        if (!isEncrypted && storedBody == null && attachment == null) {
            throw new ChatException(Reason.BAD_REQUEST, "Message must not be empty");
        }

        ChatAccess access = membership.requireChatAccess(groupId, sender.userId());
        if (access.directConversation()) {
            throw new ChatException(Reason.BAD_REQUEST, "Slow mode queue is only used in group chats");
        }
        membership.requireCanSendInGroup(access);

        EffectiveChatRules rules = ruleService.getEffectiveRules(sender.orgId(), sender.region());
        if (!rules.chatEnabled()) {
            throw new ChatException(Reason.FORBIDDEN, "Chat is turned off");
        }
        if (storedBody != null && storedBody.codePointCount(0, storedBody.length()) > rules.maxMessageLength()) {
            throw new ChatException(Reason.BAD_REQUEST,
                    (attachment == null ? "Message" : "Caption") + " must be at most " + rules.maxMessageLength() + " characters");
        }
        boolean attachmentViewOnce = false;
        if (attachment != null) {
            if (isEncrypted) {
                attachmentViewOnce = Boolean.TRUE.equals(attachment.viewOnce())
                        && !"VOICE".equalsIgnoreCase(attachment.kind());
            } else {
                ValidatedAttachment spec = messageService.validateAttachment(attachment);
                membership.requireContentAllowed(access, spec.contentKind());
                attachmentViewOnce = spec.viewOnce();
            }
        }
        final boolean viewOnceFlag = attachmentViewOnce;
        if (request.replyToId() != null) {
            messageService.validateReplyTarget(groupId, request.replyToId());
        }

        SlowModeQueueDto dto = transactionOperations.execute(status -> {
            List<SlowModeQueueEntity> pending = queueRepository
                    .findByGroupIdAndSenderIdAndStatusOrderByScheduledReleaseAtAscCreatedAtAsc(
                            groupId, sender.userId(), SlowModeQueueStatus.PENDING);
            if (pending.size() >= MAX_STACK_PER_USER_GROUP) {
                throw new ChatException(Reason.TOO_MANY_REQUESTS,
                        "You can stack at most " + MAX_STACK_PER_USER_GROUP + " queued messages at once");
            }

            Instant now = now();
            int slow = access.owner() ? 0 : access.slowModeSeconds();
            Instant firstSlot = slow <= 0
                    ? now
                    : slowModeTracker.nextAllowedAt(groupId, sender.userId(), slow).orElse(now);
            if (firstSlot.isBefore(now)) {
                firstSlot = now;
            }
            Instant scheduledAt = pending.isEmpty()
                    ? firstSlot
                    : maxInstant(firstSlot, pending.getLast().getScheduledReleaseAt().plusSeconds(slow), now);

            SlowModeQueueEntity entry = new SlowModeQueueEntity(
                    groupId,
                    sender.userId(),
                    sender.orgId(),
                    sender.region(),
                    storedBody,
                    request.replyToId(),
                    attachment == null ? null : attachment.attachmentId(),
                    attachment == null ? null : attachment.kind(),
                    attachment == null ? null : (isEncrypted ? "encrypted.bin" : attachment.fileName()),
                    attachment == null ? null : (isEncrypted ? "application/octet-stream" : attachment.contentType()),
                    attachment == null ? null : attachment.sizeBytes(),
                    attachment == null ? null : attachment.durationMs(),
                    viewOnceFlag,
                    scheduledAt,
                    now
            );
            if (isEncrypted) {
                entry.setE2eePayload(1, request.e2eeEpoch(), request.e2eeCiphertext().strip(), request.e2eeSenderDeviceId());
            }
            SlowModeQueueEntity saved = queueRepository.saveAndFlush(entry);
            return SlowModeQueueDto.from(saved, pending.size() + 1);
        });
        events.publish(ChatEvent.queueUpdated(groupId, sender.userId()));
        return dto;
    }

    public List<SlowModeQueueDto> cancel(UUID userId, UUID groupId, UUID queueId) {
        membership.requireMember(groupId, userId);
        List<SlowModeQueueDto> updated = transactionOperations.execute(status -> {
            SlowModeQueueEntity entry = queueRepository.findByIdAndGroupId(queueId, groupId)
                    .orElseThrow(() -> new ChatException(Reason.NOT_FOUND, "Queued message not found"));
            if (!userId.equals(entry.getSenderId())) {
                throw new ChatException(Reason.FORBIDDEN, "You can only cancel your own queued messages");
            }
            if (entry.getStatus() == SlowModeQueueStatus.PENDING) {
                entry.markCancelled("Cancelled by sender");
                queueRepository.saveAndFlush(entry);
            }
            List<SlowModeQueueEntity> remaining = queueRepository
                    .findByGroupIdAndSenderIdAndStatusOrderByScheduledReleaseAtAscCreatedAtAsc(
                            groupId, userId, SlowModeQueueStatus.PENDING);
            if (remaining.isEmpty()) {
                return List.of();
            }
            int slow = 0;
            try {
                ChatAccess access = membership.requireChatAccess(groupId, userId);
                slow = access.owner() ? 0 : access.slowModeSeconds();
            } catch (ChatException ignored) {
                // Keep zero-gap fallback if access check cannot complete while cancelling.
            }
            Instant now = now();
            Instant firstSlot = slow <= 0
                    ? now
                    : slowModeTracker.nextAllowedAt(groupId, userId, slow).orElse(now);
            rebalanceSchedule(remaining, maxInstant(firstSlot, now, now), slow);
            queueRepository.saveAll(remaining);
            return toDtos(remaining);
        });
        events.publish(ChatEvent.queueUpdated(groupId, userId));
        return updated == null ? List.of() : updated;
    }

    public void processDueQueues() {
        List<Object[]> pairs = queueRepository.findDistinctPendingGroupUsers();
        for (Object[] pair : pairs) {
            if (pair == null || pair.length < 2 || !(pair[0] instanceof UUID groupId) || !(pair[1] instanceof UUID senderId)) {
                continue;
            }
            try {
                processNextForUser(groupId, senderId);
            } catch (RuntimeException ex) {
                log.warn("Failed processing slow-mode queue for group {} user {}", groupId, senderId, ex);
            }
        }
    }

    public void processNextForUser(UUID groupId, UUID senderId) {
        Boolean shouldNotifyQueueChange = transactionOperations.execute(status -> {
            List<SlowModeQueueEntity> pending = queueRepository
                    .findByGroupIdAndSenderIdAndStatusOrderByScheduledReleaseAtAscCreatedAtAsc(
                            groupId, senderId, SlowModeQueueStatus.PENDING);
            if (pending.isEmpty()) {
                return Boolean.FALSE;
            }

            ChatAccess access;
            try {
                access = membership.requireChatAccess(groupId, senderId);
            } catch (ChatException ex) {
                if (ex.getReason() == Reason.FORBIDDEN) {
                    cancelAll(pending, ex.getMessage());
                    return Boolean.TRUE;
                }
                return Boolean.FALSE;
            }

            if (!access.canSendMessages()) {
                cancelAll(pending, "Permissions or mute settings prevent sending queued messages");
                return Boolean.TRUE;
            }

            SlowModeQueueEntity head = pending.getFirst();
            EffectiveChatRules rules = ruleService.getEffectiveRules(head.getOrgId(), head.getRegion());
            if (!rules.chatEnabled()) {
                cancelAll(pending, "Chat is turned off");
                return Boolean.TRUE;
            }

            Instant now = now();
            int slow = access.owner() ? 0 : access.slowModeSeconds();
            Instant earliestAllowed = slow <= 0
                    ? now
                    : slowModeTracker.nextAllowedAt(groupId, senderId, slow).orElse(now);

            if (head.getScheduledReleaseAt().isAfter(earliestAllowed)) {
                Instant base = maxInstant(earliestAllowed, now, now);
                rebalanceSchedule(pending, base, slow);
                queueRepository.saveAll(pending);
                if (head.getScheduledReleaseAt().isAfter(now)) {
                    return Boolean.TRUE;
                }
            } else if (earliestAllowed.isAfter(now) && earliestAllowed.isAfter(head.getScheduledReleaseAt())) {
                rebalanceSchedule(pending, earliestAllowed, slow);
                queueRepository.saveAll(pending);
                return Boolean.TRUE;
            }

            if (head.getScheduledReleaseAt().isAfter(now) || earliestAllowed.isAfter(now)) {
                return Boolean.FALSE;
            }

            AttachmentRequest attachment = toAttachmentRequest(head);
            try {
                if (attachment != null && head.getE2eeVersion() == null) {
                    ValidatedAttachment spec = messageService.validateAttachment(attachment);
                    membership.requireContentAllowed(access, spec.contentKind());
                }
                if (head.getBody() != null && head.getBody().codePointCount(0, head.getBody().length()) > rules.maxMessageLength()) {
                    throw new ChatException(Reason.BAD_REQUEST, "Message exceeds max length");
                }
                if (head.getReplyToId() != null) {
                    messageService.validateReplyTarget(groupId, head.getReplyToId());
                }
            } catch (ChatException ex) {
                if (ex.getReason() == Reason.UNAVAILABLE) {
                    return Boolean.FALSE;
                }
                head.markCancelled(ex.getMessage());
                queueRepository.save(head);
                List<SlowModeQueueEntity> tail = pending.subList(1, pending.size());
                if (!tail.isEmpty()) {
                    rebalanceSchedule(tail, maxInstant(earliestAllowed, now, now), slow);
                    queueRepository.saveAll(tail);
                }
                return Boolean.TRUE;
            }

            try {
                MessageDto released = messageService.releaseQueuedMessage(
                        groupId,
                        senderId,
                        head.getBody(),
                        head.getReplyToId(),
                        attachment,
                        head.getE2eeVersion(),
                        head.getE2eeEpoch(),
                        head.getE2eeCiphertext(),
                        head.getE2eeSenderDeviceId(),
                        rules.maxMessagesPerMinute()
                );
                head.markReleased(released.messageId());
                queueRepository.save(head);
                if (slow > 0) {
                    slowModeTracker.markSent(groupId, senderId, released.createdAt(), slow);
                }
                List<SlowModeQueueEntity> tail = pending.subList(1, pending.size());
                if (!tail.isEmpty()) {
                    Instant nextSlot = slow <= 0 ? now : released.createdAt().plusSeconds(slow);
                    rebalanceSchedule(tail, maxInstant(nextSlot, now, now), slow);
                    queueRepository.saveAll(tail);
                }
                return Boolean.TRUE;
            } catch (ChatException ex) {
                if (ex.getReason() == Reason.TOO_MANY_REQUESTS) {
                    Instant backoff = now.plusSeconds(Math.max(5, slow));
                    rebalanceSchedule(pending, backoff, slow);
                    queueRepository.saveAll(pending);
                    return Boolean.TRUE;
                }
                head.markFailed(ex.getMessage());
                queueRepository.save(head);
                return Boolean.TRUE;
            }
        });

        if (Boolean.TRUE.equals(shouldNotifyQueueChange)) {
            events.publish(ChatEvent.queueUpdated(groupId, senderId));
        }
    }

    private void cancelAll(List<SlowModeQueueEntity> items, String reason) {
        for (SlowModeQueueEntity item : items) {
            item.markCancelled(reason);
        }
        queueRepository.saveAll(items);
    }

    private static void rebalanceSchedule(List<SlowModeQueueEntity> items, Instant firstSlot, int slowModeSeconds) {
        Instant cursor = firstSlot;
        for (SlowModeQueueEntity item : items) {
            item.setScheduledReleaseAt(cursor);
            cursor = cursor.plusSeconds(Math.max(0, slowModeSeconds));
        }
    }

    private static AttachmentRequest toAttachmentRequest(SlowModeQueueEntity entity) {
        if (entity.getAttachmentId() == null) {
            return null;
        }
        return new AttachmentRequest(
                entity.getAttachmentId(),
                entity.getAttachmentKind(),
                entity.getAttachmentFileName(),
                entity.getAttachmentContentType(),
                entity.getAttachmentSizeBytes(),
                entity.getAttachmentDurationMs(),
                entity.isAttachmentViewOnce() ? Boolean.TRUE : null
        );
    }

    private static List<SlowModeQueueDto> toDtos(List<SlowModeQueueEntity> entities) {
        if (entities.isEmpty()) {
            return List.of();
        }
        List<SlowModeQueueDto> out = new java.util.ArrayList<>(entities.size());
        for (int i = 0; i < entities.size(); i++) {
            out.add(SlowModeQueueDto.from(entities.get(i), i + 1));
        }
        return List.copyOf(out);
    }

    private static Instant maxInstant(Instant a, Instant b, Instant c) {
        Instant best = a.isAfter(b) ? a : b;
        return best.isAfter(c) ? best : c;
    }

    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }
}
