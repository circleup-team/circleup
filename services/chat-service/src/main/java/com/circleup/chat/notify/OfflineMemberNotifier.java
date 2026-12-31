package com.circleup.chat.notify;

import com.circleup.chat.direct.DirectConversationStore;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.grpc.client.GroupServiceException;
import com.circleup.chat.live.ChatPresence;
import com.circleup.chat.messages.MessageDto;
import java.time.Duration;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

/**
 * Tells the members who do not have a group's chat open that a message arrived, through Group
 * Service's NotifyGroup (the bell list, and a push to their open apps). A member is told once,
 * then not again for that group until they read the chat or {@code quiet-period} passes, so a busy
 * chat does not fill their notifications. It runs after the send has answered and never fails it.
 */
@Component
public class OfflineMemberNotifier {

    public static final String NOTIFICATION_TYPE = "CHAT_MESSAGE";
    static final int PREVIEW_LENGTH = 100;

    private static final Logger log = LoggerFactory.getLogger(OfflineMemberNotifier.class);

    private final GroupServiceClient groupService;
    private final ChatPresence presence;
    private final StringRedisTemplate redis;
    private final Executor executor;
    private final Duration quietPeriod;
    private DirectConversationStore directConversations;
    @Value("${FEATURE_DIRECT_CHAT_MUTE:true}")
    private boolean muteEnabled = true;

    @Autowired
    public OfflineMemberNotifier(
            GroupServiceClient groupService,
            ChatPresence presence,
            StringRedisTemplate redis,
            @Qualifier(ChatNotifyConfig.EXECUTOR) Executor executor,
            @Value("${circleup.chat.notify.quiet-period:PT10M}") Duration quietPeriod
    ) {
        this.groupService = groupService;
        this.presence = presence;
        this.redis = redis;
        this.executor = executor;
        this.quietPeriod = quietPeriod;
    }

    @Autowired(required = false)
    public void setDirectConversations(DirectConversationStore directConversations) {
        this.directConversations = directConversations;
    }

    /** Notifies, in the background, the members of the message's group who are away. */
    public void messageSent(MessageDto message) {
        try {
            executor.execute(() -> notifyAway(message));
        } catch (RejectedExecutionException ex) {
            log.warn("Too many chat notifications queued; skipping message {}", message.messageId());
        }
    }

    /** The member has read the group's chat, so the next message may notify them again. */
    public void chatRead(UUID groupId, UUID userId) {
        try {
            redis.delete(quietKey(groupId, userId));
        } catch (RuntimeException ex) {
            log.warn("Could not reset chat notifications of group {}", groupId, ex);
        }
    }

    void notifyAway(MessageDto message) {
        UUID groupId = message.groupId();
        try {
            Optional<DirectConversationStore.Pair> direct = directConversations == null
                    ? Optional.empty()
                    : directConversations.findParticipants(groupId);
            if (direct.isPresent()) {
                notifyDirectPeer(message, groupId, direct.get());
                return;
            }
            List<UUID> members = groupService.memberIds(groupId);
            Set<UUID> online = presence.onlineUserIds(groupId);
            Set<UUID> exclude = new HashSet<>(members);
            for (UUID member : members) {
                if (!member.equals(message.senderId()) && !online.contains(member) && startQuietPeriod(groupId, member)) {
                    exclude.remove(member);
                }
            }
            if (exclude.size() == members.size()) {
                return;
            }
            String groupName = groupService.groupName(groupId).orElse("your group");
            Map<String, String> data = new LinkedHashMap<>();
            data.put("groupId", groupId.toString());
            data.put("messageId", message.messageId().toString());
            int notified = groupService.notifyGroup(groupId, NOTIFICATION_TYPE, "New message in " + groupName,
                    preview(message), exclude, data);
            log.debug("Message {} notified {} members of group {}", message.messageId(), notified, groupId);
        } catch (GroupServiceException ex) {
            log.warn("Could not notify the members of group {} about message {}", groupId, message.messageId(), ex);
        } catch (RuntimeException ex) {
            log.error("Chat notification for message {} failed", message.messageId(), ex);
        }
    }

    private void notifyDirectPeer(MessageDto message, UUID conversationId, DirectConversationStore.Pair pair) {
        if (message.senderId() == null) {
            return;
        }
        UUID peerId = pair.peerOf(message.senderId());
        if (muteEnabled && directConversations.mutedBy(peerId).contains(conversationId)) {
            return;
        }
        if (groupService.isBlocked(pair.low(), pair.high())) {
            return;
        }
        Set<UUID> online = presence.onlineUserIds(conversationId);
        if (online.contains(peerId) || !startQuietPeriod(conversationId, peerId)) {
            return;
        }
        Map<String, String> data = new LinkedHashMap<>();
        data.put("conversationId", conversationId.toString());
        data.put("callScope", "DIRECT");
        data.put("messageId", message.messageId().toString());
        groupService.notifyUsers(
                List.of(peerId),
                NOTIFICATION_TYPE,
                "New direct message",
                preview(message),
                data
        );
    }

    /** @return true if the member was not told about this group within the quiet period */
    private boolean startQuietPeriod(UUID groupId, UUID userId) {
        try {
            return !Boolean.FALSE.equals(redis.opsForValue().setIfAbsent(quietKey(groupId, userId), "1", quietPeriod));
        } catch (RuntimeException ex) {
            log.warn("Could not check chat notification quiet period; notifying", ex);
            return true;
        }
    }

    static String preview(MessageDto message) {
        if (message.e2eeVersion() != null) {
            return "New encrypted message";
        }
        if (message.attachment() != null && Boolean.TRUE.equals(message.attachment().viewOnce())) {
            return "IMAGE".equals(message.attachment().kind()) ? "Sent a one-time photo" : "Sent a one-time video";
        }
        if (message.body() != null && !message.body().isBlank()) {
            return preview(message.body());
        }
        if (message.attachment() != null) {
            return switch (message.attachment().kind()) {
                case "IMAGE" -> "Sent a photo";
                case "VOICE" -> "Sent a voice message";
                default -> "Sent a file: " + message.attachment().fileName();
            };
        }
        return "New message";
    }

    static String preview(String body) {
        if (body == null) {
            return "New message";
        }
        if (body.codePointCount(0, body.length()) <= PREVIEW_LENGTH) {
            return body;
        }
        return body.substring(0, body.offsetByCodePoints(0, PREVIEW_LENGTH - 1)).stripTrailing() + "\u2026";
    }

    static String quietKey(UUID groupId, UUID userId) {
        return "chat:notified:" + groupId + ":" + userId;
    }
}
