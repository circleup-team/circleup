package com.circleup.group.notifications;

import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.grpc.GroupMemberCache;
import io.grpc.Status;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Application service managing persisted user notifications, Redis Pub/Sub dispatch,
 * and REST inbox queries/read receipts (FR-GRP-10).
 */
@Service
public class NotificationService {

    static final int MAX_TITLE_LENGTH = 255;
    static final int MAX_TYPE_LENGTH = 64;
    /** What Chat Service sends for a new message: the one type a muted group keeps quiet. */
    static final String CHAT_MESSAGE_TYPE = "CHAT_MESSAGE";

    private final NotificationRepository notificationRepository;
    private final GroupRepository groupRepository;
    private final GroupMemberRepository groupMemberRepository;
    private final GroupMemberCache groupMemberCache;
    private final NotificationEventPublisher eventPublisher;
    private final Clock clock;
    // Not a constructor argument, so that code built without Spring gets every feature.
    @Value("${FEATURE_GROUP_MUTE_ARCHIVE:true}")
    private boolean muteEnabled = true;

    @Autowired
    public NotificationService(
            NotificationRepository notificationRepository,
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            GroupMemberCache groupMemberCache,
            NotificationEventPublisher eventPublisher
    ) {
        this(
                notificationRepository,
                groupRepository,
                groupMemberRepository,
                groupMemberCache,
                eventPublisher,
                Clock.systemUTC()
        );
    }

    NotificationService(
            NotificationRepository notificationRepository,
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            GroupMemberCache groupMemberCache,
            NotificationEventPublisher eventPublisher,
            Clock clock
    ) {
        this.notificationRepository = Objects.requireNonNull(
                notificationRepository,
                "notificationRepository must not be null"
        );
        this.groupRepository = Objects.requireNonNull(groupRepository, "groupRepository must not be null");
        this.groupMemberRepository = Objects.requireNonNull(
                groupMemberRepository,
                "groupMemberRepository must not be null"
        );
        this.groupMemberCache = groupMemberCache;
        this.eventPublisher = Objects.requireNonNull(eventPublisher, "eventPublisher must not be null");
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
    }

    /**
     * Persists notifications for each distinct target user and publishes them to Redis Pub/Sub.
     */
    @Transactional
    public List<NotificationResponse> notifyUsers(
            Collection<UUID> userIds,
            String title,
            String message,
            String notificationType,
            Map<String, String> data
    ) {
        return notifyUsers(userIds, title, message, notificationType, data, null);
    }

    /**
     * Persists group-scoped notifications for all members of {@code groupId} except
     * {@code excludeUserIds}, and publishes them to Redis Pub/Sub. Members who muted the group get
     * none about new chat messages.
     */
    @Transactional
    public List<NotificationResponse> notifyGroup(
            UUID groupId,
            String title,
            String message,
            String notificationType,
            Collection<UUID> excludeUserIds,
            Map<String, String> data
    ) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        String validTitle = requireNonBlankBounded(title, "title", MAX_TITLE_LENGTH);
        String validMessage = requireNonBlank(message, "message");
        String validType = requireNonBlankBounded(notificationType, "notificationType", MAX_TYPE_LENGTH);

        if (!groupRepository.existsById(groupId)) {
            throw Status.NOT_FOUND
                    .withDescription("Group not found: " + groupId)
                    .asRuntimeException();
        }

        Set<UUID> excluded = excludeUserIds == null ? Set.of() : new HashSet<>(excludeUserIds);
        if (muteEnabled && CHAT_MESSAGE_TYPE.equals(validType)) {
            excluded = new HashSet<>(excluded);
            excluded.addAll(groupMemberRepository.findUserIdsWhoMuted(groupId));
        }
        Set<UUID> skipped = excluded;
        List<UUID> memberIds = resolveGroupMemberIds(groupId);
        List<UUID> targetUserIds = memberIds.stream()
                .filter(id -> !skipped.contains(id))
                .toList();

        if (targetUserIds.isEmpty()) {
            return List.of();
        }
        return persistAndPublish(targetUserIds, validTitle, validMessage, validType, data, groupId);
    }

    @Transactional(readOnly = true)
    public Page<NotificationResponse> listNotifications(UUID userId, boolean unreadOnly, Pageable pageable) {
        Objects.requireNonNull(userId, "userId must not be null");
        Objects.requireNonNull(pageable, "pageable must not be null");

        Page<NotificationEntity> page = unreadOnly
                ? notificationRepository.findByUserIdAndReadFalseOrderByCreatedAtDesc(userId, pageable)
                : notificationRepository.findByUserIdOrderByCreatedAtDesc(userId, pageable);
        return page.map(NotificationResponse::from);
    }

    @Transactional(readOnly = true)
    public long getUnreadCount(UUID userId) {
        Objects.requireNonNull(userId, "userId must not be null");
        return notificationRepository.countByUserIdAndReadFalse(userId);
    }

    @Transactional
    public NotificationResponse markAsRead(UUID notificationId, UUID userId) {
        Objects.requireNonNull(notificationId, "notificationId must not be null");
        Objects.requireNonNull(userId, "userId must not be null");

        NotificationEntity entity = notificationRepository.findByIdAndUserId(notificationId, userId)
                .orElseThrow(() -> Status.NOT_FOUND
                        .withDescription("Notification not found: " + notificationId)
                        .asRuntimeException());

        if (!entity.isRead()) {
            entity.setRead(true);
            entity = notificationRepository.save(entity);
        }
        return NotificationResponse.from(entity);
    }

    @Transactional
    public int markAllAsRead(UUID userId) {
        Objects.requireNonNull(userId, "userId must not be null");
        return notificationRepository.markAllAsReadByUserId(userId);
    }

    private List<NotificationResponse> notifyUsers(
            Collection<UUID> userIds,
            String title,
            String message,
            String notificationType,
            Map<String, String> data,
            UUID groupId
    ) {
        if (userIds == null || userIds.isEmpty()) {
            throw new IllegalArgumentException("user_ids must not be empty");
        }
        String validTitle = requireNonBlankBounded(title, "title", MAX_TITLE_LENGTH);
        String validMessage = requireNonBlank(message, "message");
        String validType = requireNonBlankBounded(notificationType, "notificationType", MAX_TYPE_LENGTH);

        Set<UUID> deduplicated = new LinkedHashSet<>();
        for (UUID userId : userIds) {
            if (userId == null) {
                throw new IllegalArgumentException("user_ids must not contain null entries");
            }
            deduplicated.add(userId);
        }

        return persistAndPublish(
                List.copyOf(deduplicated),
                validTitle,
                validMessage,
                validType,
                data,
                groupId
        );
    }

    private List<NotificationResponse> persistAndPublish(
            List<UUID> targetUserIds,
            String title,
            String message,
            String notificationType,
            Map<String, String> data,
            UUID groupId
    ) {
        Instant now = Instant.now(clock);
        Map<String, Object> sanitizedData = toJsonData(data);
        List<NotificationEntity> toSave = new ArrayList<>(targetUserIds.size());
        for (UUID targetUserId : targetUserIds) {
            NotificationEntity entity = new NotificationEntity(
                    targetUserId,
                    groupId,
                    notificationType,
                    title,
                    message,
                    sanitizedData
            );
            entity.setCreatedAt(now);
            toSave.add(entity);
        }

        List<NotificationEntity> saved = notificationRepository.saveAll(toSave);
        List<NotificationResponse> responses = saved.stream()
                .map(NotificationResponse::from)
                .toList();
        for (NotificationResponse response : responses) {
            eventPublisher.publish(response);
        }
        return responses;
    }

    private List<UUID> resolveGroupMemberIds(UUID groupId) {
        if (groupMemberCache != null) {
            List<String> cached = groupMemberCache.getMemberIds(groupId);
            List<UUID> resolved = new ArrayList<>(cached.size());
            for (String rawId : cached) {
                resolved.add(UUID.fromString(rawId));
            }
            return resolved;
        }
        return groupMemberRepository.findByGroupId(groupId).stream()
                .map(GroupMemberEntity::getUserId)
                .toList();
    }

    private static Map<String, Object> toJsonData(Map<String, String> data) {
        if (data == null || data.isEmpty()) {
            return Map.of();
        }
        Map<String, Object> result = new LinkedHashMap<>(data.size());
        for (Map.Entry<String, String> entry : data.entrySet()) {
            if (entry.getKey() != null && !entry.getKey().isBlank()) {
                result.put(entry.getKey(), entry.getValue());
            }
        }
        return result;
    }

    private static String requireNonBlank(String value, String fieldName) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(fieldName + " must not be blank");
        }
        return value.trim();
    }

    private static String requireNonBlankBounded(String value, String fieldName, int maxLength) {
        String trimmed = requireNonBlank(value, fieldName);
        if (trimmed.length() > maxLength) {
            throw new IllegalArgumentException(fieldName + " must not exceed " + maxLength + " characters");
        }
        return trimmed;
    }
}
