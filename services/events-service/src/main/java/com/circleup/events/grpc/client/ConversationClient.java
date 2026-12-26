package com.circleup.events.grpc.client;

import com.circleup.events.grpc.client.ChatServiceClient.DirectChat;
import com.circleup.proto.group.GroupServiceGrpc;
import io.grpc.StatusRuntimeException;
import java.time.Duration;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * A {@link GroupServiceClient} whose groups may also be direct chats, which Group Service does not know:
 * whoever it finds in no such group is looked up in Chat Service.
 */
public class ConversationClient extends GroupServiceClient {

    /** The role of the two people of a direct chat. Neither manages the other's events. */
    public static final String ROLE_DIRECT = "DIRECT";
    /** As {@link #ROLE_DIRECT}, when they may not write to each other (any more). */
    public static final String ROLE_DIRECT_READ_ONLY = "DIRECT_READ_ONLY";

    private final ChatServiceClient chat;

    public ConversationClient(
            GroupServiceGrpc.GroupServiceBlockingStub stub,
            Duration deadline,
            ChatServiceClient chat
    ) {
        super(stub, deadline);
        this.chat = chat;
    }

    @Override
    public Optional<String> memberRole(UUID groupId, UUID userId) {
        Optional<String> role = super.memberRole(groupId, userId);
        if (role.isPresent()) {
            return role;
        }
        DirectChat direct = directChat(groupId);
        if (!direct.people().contains(userId)) {
            return Optional.empty();
        }
        return Optional.of(direct.canWrite() ? ROLE_DIRECT : ROLE_DIRECT_READ_ONLY);
    }

    @Override
    public Set<UUID> memberIds(UUID groupId) {
        Set<UUID> members = super.memberIds(groupId);
        return members.isEmpty() ? directChat(groupId).people() : members;
    }

    /** In a direct chat: tells the other one, unless one of them blocked the other. */
    @Override
    public int notifyGroup(
            UUID groupId,
            String notificationType,
            String title,
            String message,
            Collection<UUID> excludeUserIds,
            Map<String, String> data
    ) {
        if (!super.memberIds(groupId).isEmpty()) {
            return super.notifyGroup(groupId, notificationType, title, message, excludeUserIds, data);
        }
        DirectChat direct = directChat(groupId);
        List<UUID> others = direct.people().stream().filter(id -> !excludeUserIds.contains(id)).toList();
        if (!direct.canWrite() || others.isEmpty()) {
            return 0;
        }
        Map<String, String> directData = new LinkedHashMap<>(data);
        directData.put("conversationId", groupId.toString());
        directData.put("callScope", "DIRECT");
        return notifyUsers(others, notificationType, title, message, directData);
    }

    private DirectChat directChat(UUID conversationId) {
        try {
            return chat.directChat(conversationId);
        } catch (StatusRuntimeException ex) {
            throw new GroupServiceException("(Chat Service) GetDirectParticipants", ex);
        }
    }
}
