package com.circleup.chat.membership;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.grpc.client.GroupServiceClient;
import com.circleup.chat.grpc.client.GroupServiceException;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Asks Group Service whether a user is a member of a group. Every chat request goes through it.
 */
@Component
public class MembershipGuard {

    private static final Logger log = LoggerFactory.getLogger(MembershipGuard.class);

    private final GroupServiceClient groupServiceClient;

    public MembershipGuard(GroupServiceClient groupServiceClient) {
        this.groupServiceClient = groupServiceClient;
    }

    /**
     * @throws ChatException FORBIDDEN for a non-member, UNAVAILABLE when Group Service cannot answer
     */
    public void requireMember(UUID groupId, UUID userId) {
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

    /**
     * The group's current members, for a member of it.
     *
     * @throws ChatException FORBIDDEN for a non-member, UNAVAILABLE when Group Service cannot answer
     */
    public List<UUID> requireMemberAndList(UUID groupId, UUID userId) {
        List<UUID> members;
        try {
            members = groupServiceClient.memberIds(groupId);
        } catch (GroupServiceException ex) {
            log.warn("Could not list the members of group {}", groupId, ex);
            throw new ChatException(Reason.UNAVAILABLE, "Chat is not available right now; try again", ex);
        }
        if (!members.contains(userId)) {
            throw new ChatException(Reason.FORBIDDEN, "You are not a member of this group");
        }
        return members;
    }

    /**
     * Requires the caller to be a group {@code OWNER} or {@code ADMIN}.
     *
     * @throws ChatException FORBIDDEN for non-members or plain members, UNAVAILABLE when Group Service cannot answer
     */
    public void requireAdminOrOwner(UUID groupId, UUID userId) {
        String role;
        try {
            role = groupServiceClient.memberRole(groupId, userId).orElse(null);
        } catch (GroupServiceException ex) {
            log.warn("Could not check membership role of group {}", groupId, ex);
            throw new ChatException(Reason.UNAVAILABLE, "Chat is not available right now; try again", ex);
        }
        if (role == null) {
            throw new ChatException(Reason.FORBIDDEN, "You are not a member of this group");
        }
        if (!"OWNER".equals(role) && !"ADMIN".equals(role)) {
            throw new ChatException(Reason.FORBIDDEN, "Only group owners and admins can pin or unpin messages");
        }
    }
}
