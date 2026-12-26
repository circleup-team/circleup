package com.circleup.chat.presence;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.presence.OnlineUsers.UserPresence;
import com.circleup.common.security.CurrentUser;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

/**
 * Online and last seen. Only people who share a group see it of each other, so it is asked per
 * group.
 */
@RestController
public class PresenceController {

    private final MembershipGuard membership;
    private final OnlineUsers onlineUsers;
    private final LastSeenPrivacyStore privacy;

    public PresenceController(MembershipGuard membership, OnlineUsers onlineUsers, LastSeenPrivacyStore privacy) {
        this.membership = membership;
        this.onlineUsers = onlineUsers;
        this.privacy = privacy;
    }

    /**
     * Every current member, the caller too. Someone who hides it is only marked as hidden, except to
     * themselves; that holds with FEATURE_LAST_SEEN_PRIVACY off as well. 404 with FEATURE_PRESENCE off, 403
     * for a non-member.
     */
    @GetMapping("/api/v1/groups/{groupId}/presence")
    public GroupPresenceResponse presence(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID groupId) {
        if (!onlineUsers.isEnabled()) {
            throw new ChatException(Reason.NOT_FOUND, "Online status is switched off");
        }
        List<UUID> members = membership.requireMemberAndList(groupId, user.userId());
        if (membership.isDirectBlocked(groupId)) {
            return new GroupPresenceResponse(groupId, onlineUsers.of(List.of(user.userId())));
        }
        Set<UUID> hidden = privacy.hiddenAmong(members);
        return new GroupPresenceResponse(groupId, onlineUsers.of(members).stream()
                .map(member -> hidden.contains(member.userId()) && !member.userId().equals(user.userId())
                        ? UserPresence.hidden(member.userId())
                        : member)
                .toList());
    }

    public record GroupPresenceResponse(UUID groupId, List<UserPresence> members) {
    }
}
