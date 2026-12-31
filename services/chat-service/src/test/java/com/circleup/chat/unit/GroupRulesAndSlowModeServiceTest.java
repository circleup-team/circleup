package com.circleup.chat.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.grpc.client.GroupServiceClient.ChatMemberAccessSnapshot;
import com.circleup.chat.live.ChatEvent;
import com.circleup.chat.live.ChatEventPublisher;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.messages.AttachmentRequest;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageEntity;
import com.circleup.chat.messages.MessageRepository;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.messages.MessageType;
import com.circleup.chat.messages.SendRateLimiter;
import com.circleup.chat.notify.OfflineMemberNotifier;
import com.circleup.chat.polls.CreatePollRequest;
import com.circleup.chat.polls.PollDto;
import com.circleup.chat.polls.PollOptionDto;
import com.circleup.chat.polls.PollService;
import com.circleup.chat.polls.PollStore;
import com.circleup.chat.polls.VotePollRequest;
import com.circleup.chat.reactions.ReactionService;
import com.circleup.chat.reactions.ReactionStore;
import com.circleup.chat.reads.ChatReadStore;
import com.circleup.chat.rules.ChatRuleService;
import com.circleup.chat.rules.EffectiveChatRules;
import com.circleup.chat.slowmode.ChatAccessResponse;
import com.circleup.chat.slowmode.EnqueueMessageRequest;
import com.circleup.chat.slowmode.SlowModeQueueDto;
import com.circleup.chat.slowmode.SlowModeQueueEntity;
import com.circleup.chat.slowmode.SlowModeQueueRepository;
import com.circleup.chat.slowmode.SlowModeQueueService;
import com.circleup.chat.slowmode.SlowModeQueueStatus;
import com.circleup.chat.slowmode.SlowModeTracker;
import com.circleup.common.security.CurrentUser;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.support.TransactionOperations;

class GroupRulesAndSlowModeServiceTest {

    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID OWNER_ID = UUID.randomUUID();
    private static final UUID MEMBER_ID = UUID.randomUUID();
    private static final CurrentUser OWNER = new CurrentUser(OWNER_ID, "USER", "IN-KL", "org-1");
    private static final CurrentUser MEMBER = new CurrentUser(MEMBER_ID, "USER", "IN-KL", "org-1");
    private static final EffectiveChatRules CHAT_DEFAULTS = new EffectiveChatRules(true, 2000, 100);

    private StepClock clock;
    private MessageRepository messageRepository;
    private GroupServiceClient groups;
    private MembershipGuard membership;
    private ChatRuleService rules;
    private SendRateLimiter rateLimiter;
    private ChatReadStore readStore;
    private ChatEventPublisher events;
    private OfflineMemberNotifier notifier;
    private PollStore pollStore;
    private ReactionStore reactionStore;
    private SlowModeTracker slowModeTracker;
    private SlowModeQueueRepository queueRepository;
    private List<SlowModeQueueEntity> queueRows;
    private MessageService messageService;
    private PollService pollService;
    private ReactionService reactionService;
    private SlowModeQueueService slowModeQueueService;

    @BeforeEach
    void setUp() {
        clock = new StepClock(Instant.parse("2026-12-28T12:00:00Z"));
        messageRepository = mock(MessageRepository.class);
        groups = mock(GroupServiceClient.class);
        membership = new MembershipGuard(groups);
        rules = mock(ChatRuleService.class);
        rateLimiter = mock(SendRateLimiter.class);
        readStore = mock(ChatReadStore.class);
        events = mock(ChatEventPublisher.class);
        notifier = mock(OfflineMemberNotifier.class);
        pollStore = mock(PollStore.class);
        reactionStore = mock(ReactionStore.class);
        slowModeTracker = new SlowModeTracker(clock);
        queueRepository = mock(SlowModeQueueRepository.class);
        queueRows = new ArrayList<>();

        messageService = new MessageService(
                messageRepository, membership, rules, rateLimiter, readStore, events, notifier, clock, pollStore);
        messageService.setSlowModeTracker(slowModeTracker);

        pollService = new PollService(
                messageRepository, pollStore, membership, rules, rateLimiter, readStore, events, notifier, clock);
        pollService.setSlowModeTracker(slowModeTracker);

        reactionService = new ReactionService(messageRepository, membership, rules, reactionStore, events, true);

        slowModeQueueService = new SlowModeQueueService(
                queueRepository,
                slowModeTracker,
                membership,
                rules,
                messageService,
                events,
                TransactionOperations.withoutTransaction(),
                clock
        );

        when(groups.isMember(GROUP, OWNER_ID)).thenReturn(true);
        when(groups.isMember(GROUP, MEMBER_ID)).thenReturn(true);
        when(rules.getEffectiveRules(any(), any())).thenReturn(CHAT_DEFAULTS);
        when(rateLimiter.tryAcquire(any(), any(), anyInt())).thenReturn(true);
        when(messageRepository.saveAndFlush(any())).thenAnswer(inv -> {
            MessageEntity e = inv.getArgument(0);
            if (e.getId() == null) {
                ReflectionTestUtils.setField(e, "id", UUID.randomUUID());
            }
            return e;
        });

        when(queueRepository.saveAndFlush(any())).thenAnswer(inv -> upsertRow(inv.getArgument(0)));
        when(queueRepository.save(any())).thenAnswer(inv -> upsertRow(inv.getArgument(0)));
        when(queueRepository.saveAll(any())).thenAnswer(inv -> {
            @SuppressWarnings("unchecked")
            Iterable<SlowModeQueueEntity> items = (Iterable<SlowModeQueueEntity>) inv.getArgument(0);
            List<SlowModeQueueEntity> out = new ArrayList<>();
            items.forEach(item -> out.add(upsertRow(item)));
            return out;
        });
        when(queueRepository.findByGroupIdAndSenderIdAndStatusOrderByScheduledReleaseAtAscCreatedAtAsc(
                any(), any(), any())).thenAnswer(inv -> {
            UUID g = inv.getArgument(0);
            UUID u = inv.getArgument(1);
            SlowModeQueueStatus st = inv.getArgument(2);
            return queueRows.stream()
                    .filter(r -> r.getGroupId().equals(g) && r.getSenderId().equals(u) && r.getStatus() == st)
                    .sorted(Comparator.comparing(SlowModeQueueEntity::getScheduledReleaseAt)
                            .thenComparing(SlowModeQueueEntity::getCreatedAt))
                    .toList();
        });
        when(queueRepository.findByIdAndGroupId(any(), any())).thenAnswer(inv -> {
            UUID id = inv.getArgument(0);
            UUID g = inv.getArgument(1);
            return queueRows.stream().filter(r -> r.getId().equals(id) && r.getGroupId().equals(g)).findFirst();
        });
        when(queueRepository.findDistinctPendingGroupUsers()).thenAnswer(inv ->
                queueRows.stream()
                        .filter(r -> r.getStatus() == SlowModeQueueStatus.PENDING)
                        .map(r -> new Object[]{r.getGroupId(), r.getSenderId()})
                        .distinct()
                        .toList());
    }

    @Test
    void rule1SendMessagesOwnerOnlyBlocksMembersAllowsOwnerAndAllowsPollVotes() {
        when(groups.chatMemberAccess(GROUP, MEMBER_ID)).thenReturn(Optional.of(
                new ChatMemberAccessSnapshot(true, "MEMBER", false, null, "OWNER_ONLY", true, true, true, true, false, 0, false)));
        when(groups.chatMemberAccess(GROUP, OWNER_ID)).thenReturn(Optional.of(
                new ChatMemberAccessSnapshot(true, "OWNER", false, null, "OWNER_ONLY", false, false, false, false, false, 0, false)));

        ChatException memberBlocked = catchThrowableOfType(ChatException.class,
                () -> messageService.send(MEMBER, GROUP, "hi", null));
        assertThat(memberBlocked.getReason()).isEqualTo(Reason.FORBIDDEN);

        MessageDto ownerSent = messageService.send(OWNER, GROUP, "Announcement", null).message();
        assertThat(ownerSent.body()).isEqualTo("Announcement");

        UUID pollId = UUID.randomUUID();
        MessageEntity pollMsg = MessageEntity.poll(GROUP, OWNER_ID, "Lunch?", null, clock.instant());
        ReflectionTestUtils.setField(pollMsg, "id", pollId);
        when(messageRepository.findByIdAndGroupId(pollId, GROUP)).thenReturn(Optional.of(pollMsg));
        PollDto votedPoll = new PollDto(pollId, "Lunch?", false, false,
                List.of(new PollOptionDto(UUID.randomUUID(), "Yes", 1, true)), 1);
        when(pollStore.applyVote(eq(pollId), eq(MEMBER_ID), any(), any(), any()))
                .thenReturn(new PollStore.VoteOutcome(votedPoll, List.of(votedPoll.options().getFirst().id())));

        assertThat(pollService.vote(MEMBER, GROUP, pollId, new VotePollRequest(votedPoll.options().getFirst().id(), null))
                .totalVotes()).isEqualTo(1);
    }

    @Test
    void rule7MutedMemberCannotSendVoteReactOrTypeAndRule8OwnerCanDeleteMemberMessages() {
        when(groups.chatMemberAccess(GROUP, MEMBER_ID)).thenReturn(Optional.of(
                new ChatMemberAccessSnapshot(true, "MEMBER", true, clock.instant().plusSeconds(600),
                        "EVERYONE", true, true, true, true, false, 0, false)));
        when(groups.chatMemberAccess(GROUP, OWNER_ID)).thenReturn(Optional.of(
                new ChatMemberAccessSnapshot(true, "OWNER", false, null, "EVERYONE", true, true, true, true, false, 0, false)));

        assertThat(catchThrowableOfType(ChatException.class,
                () -> messageService.send(MEMBER, GROUP, "muted", null)).getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(catchThrowableOfType(ChatException.class,
                () -> reactionService.react(MEMBER, GROUP, UUID.randomUUID(), "👍")).getReason()).isEqualTo(Reason.FORBIDDEN);
        assertThat(membership.isSendRestricted(GROUP, MEMBER_ID)).isTrue();

        UUID memberMsgId = UUID.randomUUID();
        MessageEntity memberMsg = MessageEntity.text(GROUP, MEMBER_ID, "off-topic", null, clock.instant());
        ReflectionTestUtils.setField(memberMsg, "id", memberMsgId);
        when(messageRepository.findByIdAndGroupId(memberMsgId, GROUP)).thenReturn(Optional.of(memberMsg));

        MessageDto deletedByOwner = messageService.delete(OWNER_ID, GROUP, memberMsgId);
        assertThat(deletedByOwner.deleted()).isTrue();

        UUID systemMsgId = UUID.randomUUID();
        MessageEntity systemMsg = MessageEntity.system(GROUP, "Group created", clock.instant());
        ReflectionTestUtils.setField(systemMsg, "id", systemMsgId);
        when(messageRepository.findByIdAndGroupId(systemMsgId, GROUP)).thenReturn(Optional.of(systemMsg));

        assertThat(catchThrowableOfType(ChatException.class,
                () -> messageService.delete(OWNER_ID, GROUP, systemMsgId)).getReason()).isEqualTo(Reason.FORBIDDEN);
    }

    @Test
    void rule10ContentPermissionsGateMediaVideosFilesVoiceAndPolls() {
        when(groups.chatMemberAccess(GROUP, MEMBER_ID)).thenReturn(Optional.of(
                new ChatMemberAccessSnapshot(true, "MEMBER", false, null, "EVERYONE",
                        false, true, false, false, false, 0, false)));

        AttachmentRequest photo = new AttachmentRequest(UUID.randomUUID(), "IMAGE", "pic.jpg", "image/jpeg", 1024L, null);
        AttachmentRequest video = new AttachmentRequest(UUID.randomUUID(), "FILE", "clip.mp4", "video/mp4", 4096L, null);
        AttachmentRequest pdf = new AttachmentRequest(UUID.randomUUID(), "FILE", "doc.pdf", "application/pdf", 2048L, null);
        AttachmentRequest voice = new AttachmentRequest(UUID.randomUUID(), "VOICE", "note.webm", "audio/webm", 1500L, 2000);

        assertThat(catchThrowableOfType(ChatException.class,
                () -> messageService.sendAttachment(MEMBER, GROUP, null, null, null, photo)).getReason())
                .isEqualTo(Reason.FORBIDDEN);
        assertThat(catchThrowableOfType(ChatException.class,
                () -> messageService.sendAttachment(MEMBER, GROUP, null, null, null, video)).getReason())
                .isEqualTo(Reason.FORBIDDEN);
        assertThat(catchThrowableOfType(ChatException.class,
                () -> messageService.sendAttachment(MEMBER, GROUP, null, null, null, voice)).getReason())
                .isEqualTo(Reason.FORBIDDEN);
        assertThat(catchThrowableOfType(ChatException.class,
                () -> pollService.create(MEMBER, GROUP, new CreatePollRequest("Q?", List.of("A", "B"), false, null))).getReason())
                .isEqualTo(Reason.FORBIDDEN);

        // Non-video files remain allowed when allowMemberFiles=true
        MessageDto pdfSent = messageService.sendAttachment(MEMBER, GROUP, null, null, null, pdf).message();
        assertThat(pdfSent.type()).isEqualTo(MessageType.FILE);
    }

    @Test
    void rule13SlowModeStacksUpTo10ReleasesOneByOneInFifoAndAutoCancelsWhenRestricted() {
        when(groups.chatMemberAccess(GROUP, MEMBER_ID)).thenReturn(Optional.of(
                new ChatMemberAccessSnapshot(true, "MEMBER", false, null, "EVERYONE",
                        true, true, true, true, false, 15, false)));
        when(groups.chatMemberAccess(GROUP, OWNER_ID)).thenReturn(Optional.of(
                new ChatMemberAccessSnapshot(true, "OWNER", false, null, "EVERYONE",
                        true, true, true, true, false, 15, false)));

        // Direct send #1 starts 15s cooldown; owner remains exempt
        messageService.send(MEMBER, GROUP, "first live", null);
        messageService.send(OWNER, GROUP, "owner bypass 1", null);
        messageService.send(OWNER, GROUP, "owner bypass 2", null);

        ChatException directBlocked = catchThrowableOfType(ChatException.class,
                () -> messageService.send(MEMBER, GROUP, "too fast", null));
        assertThat(directBlocked.getReason()).isEqualTo(Reason.TOO_MANY_REQUESTS);

        // Member stacks 3 messages at T+2s
        clock.advanceSeconds(2);
        SlowModeQueueDto q1 = slowModeQueueService.enqueue(MEMBER, GROUP, new EnqueueMessageRequest("one", null, null));
        SlowModeQueueDto q2 = slowModeQueueService.enqueue(MEMBER, GROUP, new EnqueueMessageRequest("two", null, null));
        SlowModeQueueDto q3 = slowModeQueueService.enqueue(MEMBER, GROUP, new EnqueueMessageRequest("three", null, null));
        assertThat(q1.position()).isEqualTo(1);
        assertThat(q2.position()).isEqualTo(2);
        assertThat(q3.position()).isEqualTo(3);
        assertThat(q1.scheduledReleaseAt()).isEqualTo(Instant.parse("2026-12-28T12:00:15Z"));
        assertThat(q2.scheduledReleaseAt()).isEqualTo(Instant.parse("2026-12-28T12:00:30Z"));
        assertThat(q3.scheduledReleaseAt()).isEqualTo(Instant.parse("2026-12-28T12:00:45Z"));

        // Cancel middle message (#2) -> q3 compacts up to T+30s
        List<SlowModeQueueDto> afterCancel = slowModeQueueService.cancel(MEMBER_ID, GROUP, q2.queueId());
        assertThat(afterCancel).hasSize(2);
        assertThat(afterCancel.get(1).body()).isEqualTo("three");
        assertThat(afterCancel.get(1).scheduledReleaseAt()).isEqualTo(Instant.parse("2026-12-28T12:00:30Z"));

        ChatAccessResponse accessNow = slowModeQueueService.getAccess(MEMBER, GROUP);
        assertThat(accessNow.slowModeSeconds()).isEqualTo(15);
        assertThat(accessNow.remainingSeconds()).isEqualTo(13L);
        assertThat(accessNow.queuedMessages()).hasSize(2);

        // Advance well past BOTH slots (T+60s) and run ONE scheduler tick -> MUST release ONLY #1!
        clock.advanceSeconds(58);
        slowModeQueueService.processDueQueues();

        List<SlowModeQueueDto> afterFirstTick = slowModeQueueService.listQueued(MEMBER_ID, GROUP);
        assertThat(afterFirstTick).hasSize(1);
        assertThat(afterFirstTick.getFirst().body()).isEqualTo("three");
        assertThat(afterFirstTick.getFirst().scheduledReleaseAt()).isEqualTo(Instant.parse("2026-12-28T12:01:15Z"));

        // Now mute member -> remaining stacked item auto-cancels and emits QUEUE_UPDATED
        when(groups.chatMemberAccess(GROUP, MEMBER_ID)).thenReturn(Optional.of(
                new ChatMemberAccessSnapshot(true, "MEMBER", true, null, "EVERYONE",
                        true, true, true, true, false, 15, false)));
        slowModeQueueService.processDueQueues();
        assertThat(slowModeQueueService.listQueued(MEMBER_ID, GROUP)).isEmpty();

        ArgumentCaptor<ChatEvent> published = ArgumentCaptor.forClass(ChatEvent.class);
        verify(events, atLeastOnce()).publish(published.capture());
        assertThat(published.getAllValues().stream().filter(e -> ChatEvent.QUEUE_UPDATED.equals(e.type())).count())
                .isGreaterThanOrEqualTo(3);

        // Also enforce max stack 10 limit
        when(groups.chatMemberAccess(GROUP, MEMBER_ID)).thenReturn(Optional.of(
                new ChatMemberAccessSnapshot(true, "MEMBER", false, null, "EVERYONE",
                        true, true, true, true, false, 15, false)));
        for (int i = 0; i < 10; i++) {
            slowModeQueueService.enqueue(MEMBER, GROUP, new EnqueueMessageRequest("item " + i, null, null));
        }
        assertThat(catchThrowableOfType(ChatException.class,
                () -> slowModeQueueService.enqueue(MEMBER, GROUP, new EnqueueMessageRequest("overflow", null, null))).getReason())
                .isEqualTo(Reason.TOO_MANY_REQUESTS);
    }

    private SlowModeQueueEntity upsertRow(SlowModeQueueEntity entity) {
        if (entity.getId() == null) {
            ReflectionTestUtils.setField(entity, "id", UUID.randomUUID());
        }
        queueRows.removeIf(r -> r.getId().equals(entity.getId()));
        queueRows.add(entity);
        return entity;
    }

    private static final class StepClock extends Clock {
        private Instant current;

        private StepClock(Instant start) {
            this.current = start;
        }

        void advanceSeconds(long seconds) {
            this.current = this.current.plusSeconds(seconds);
        }

        @Override
        public ZoneId getZone() {
            return ZoneId.of("UTC");
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current;
        }
    }
}
