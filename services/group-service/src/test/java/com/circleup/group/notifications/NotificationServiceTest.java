package com.circleup.group.notifications;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.grpc.GroupMemberCache;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;

class NotificationServiceTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-22T14:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    private NotificationRepository notificationRepository;
    private GroupRepository groupRepository;
    private GroupMemberRepository groupMemberRepository;
    private GroupMemberCache groupMemberCache;
    private NotificationEventPublisher eventPublisher;
    private NotificationService notificationService;

    @BeforeEach
    void setUp() {
        notificationRepository = mock(NotificationRepository.class);
        groupRepository = mock(GroupRepository.class);
        groupMemberRepository = mock(GroupMemberRepository.class);
        groupMemberCache = mock(GroupMemberCache.class);
        eventPublisher = mock(NotificationEventPublisher.class);
        notificationService = new NotificationService(
                notificationRepository,
                groupRepository,
                groupMemberRepository,
                groupMemberCache,
                eventPublisher,
                FIXED_CLOCK
        );
    }

    @Test
    @SuppressWarnings("unchecked")
    void notifyUsersDeduplicatesPersistsAndPublishesEvents() {
        UUID userA = UUID.randomUUID();
        UUID userB = UUID.randomUUID();

        when(notificationRepository.saveAll(anyList())).thenAnswer(inv -> {
            List<NotificationEntity> entities = inv.getArgument(0);
            for (NotificationEntity entity : entities) {
                entity.setId(UUID.randomUUID());
            }
            return entities;
        });

        List<NotificationResponse> responses = notificationService.notifyUsers(
                List.of(userA, userB, userA),
                "Call started",
                "Join the group call",
                "CALL_STARTED",
                Map.of("callId", "call-42")
        );

        assertThat(responses).hasSize(2);
        assertThat(responses).extracting(NotificationResponse::userId).containsExactly(userA, userB);
        assertThat(responses).allSatisfy(resp -> {
            assertThat(resp.groupId()).isNull();
            assertThat(resp.notificationType()).isEqualTo("CALL_STARTED");
            assertThat(resp.title()).isEqualTo("Call started");
            assertThat(resp.read()).isFalse();
            assertThat(resp.createdAt()).isEqualTo(FIXED_NOW);
            assertThat(resp.data()).containsEntry("callId", "call-42");
        });

        ArgumentCaptor<List<NotificationEntity>> savedCaptor = ArgumentCaptor.forClass(List.class);
        verify(notificationRepository).saveAll(savedCaptor.capture());
        assertThat(savedCaptor.getValue()).hasSize(2);
        verify(eventPublisher, times(2)).publish(any(NotificationResponse.class));
    }

    @Test
    void notifyGroupExcludesRequestedUsersAndHandlesMissingGroup() {
        UUID groupId = UUID.randomUUID();
        UUID memberA = UUID.randomUUID();
        UUID memberB = UUID.randomUUID();
        UUID missingGroupId = UUID.randomUUID();

        when(groupRepository.existsById(missingGroupId)).thenReturn(false);
        assertThatThrownBy(() -> notificationService.notifyGroup(
                missingGroupId, "Title", "Body", "EXPENSE_ADDED", List.of(), Map.of()
        )).isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.NOT_FOUND);

        when(groupRepository.existsById(groupId)).thenReturn(true);
        when(groupMemberCache.getMemberIds(groupId)).thenReturn(List.of(memberA.toString(), memberB.toString()));
        when(notificationRepository.saveAll(anyList())).thenAnswer(inv -> {
            List<NotificationEntity> entities = inv.getArgument(0);
            for (NotificationEntity entity : entities) {
                entity.setId(UUID.randomUUID());
            }
            return entities;
        });

        List<NotificationResponse> created = notificationService.notifyGroup(
                groupId,
                "New expense",
                "Alice added Dinner",
                "EXPENSE_ADDED",
                List.of(memberA),
                Map.of("expenseId", "exp-1")
        );

        assertThat(created).hasSize(1);
        assertThat(created.getFirst().userId()).isEqualTo(memberB);
        assertThat(created.getFirst().groupId()).isEqualTo(groupId);
        verify(eventPublisher, times(1)).publish(created.getFirst());

        List<NotificationResponse> allExcluded = notificationService.notifyGroup(
                groupId,
                "New expense",
                "Alice added Dinner",
                "EXPENSE_ADDED",
                List.of(memberA, memberB),
                Map.of()
        );
        assertThat(allExcluded).isEmpty();
    }

    @Test
    void listAndMarkReadRespectOwnershipAndUnreadFilter() {
        UUID userId = UUID.randomUUID();
        UUID notificationId = UUID.randomUUID();
        UUID otherNotificationId = UUID.randomUUID();

        NotificationEntity entity = new NotificationEntity(
                userId, null, "INVITE_RECEIVED", "Group invite", "You were invited", Map.of()
        );
        entity.setId(notificationId);
        entity.setCreatedAt(FIXED_NOW);

        when(notificationRepository.findByUserIdOrderByCreatedAtDesc(userId, PageRequest.of(0, 10)))
                .thenReturn(new PageImpl<>(List.of(entity)));
        when(notificationRepository.findByUserIdAndReadFalseOrderByCreatedAtDesc(userId, PageRequest.of(0, 10)))
                .thenReturn(new PageImpl<>(List.of(entity)));
        when(notificationRepository.countByUserIdAndReadFalse(userId)).thenReturn(1L);
        when(notificationRepository.findByIdAndUserId(notificationId, userId)).thenReturn(Optional.of(entity));
        when(notificationRepository.findByIdAndUserId(otherNotificationId, userId)).thenReturn(Optional.empty());
        when(notificationRepository.save(any(NotificationEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(notificationRepository.markAllAsReadByUserId(userId)).thenReturn(3);

        assertThat(notificationService.listNotifications(userId, false, PageRequest.of(0, 10)).getContent())
                .hasSize(1);
        assertThat(notificationService.listNotifications(userId, true, PageRequest.of(0, 10)).getContent())
                .hasSize(1);
        assertThat(notificationService.getUnreadCount(userId)).isEqualTo(1L);

        NotificationResponse readResponse = notificationService.markAsRead(notificationId, userId);
        assertThat(readResponse.read()).isTrue();

        assertThatThrownBy(() -> notificationService.markAsRead(otherNotificationId, userId))
                .isInstanceOf(StatusRuntimeException.class)
                .extracting(ex -> ((StatusRuntimeException) ex).getStatus().getCode())
                .isEqualTo(Status.Code.NOT_FOUND);

        assertThat(notificationService.markAllAsRead(userId)).isEqualTo(3);
        verify(notificationRepository, never()).findById(any());
    }
}
