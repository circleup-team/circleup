package com.circleup.chat.live;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.live.ChatSessionRegistry.Connection;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.presence.OnlineUsers;
import java.util.UUID;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;

/**
 * Every 20 seconds (well inside the 60 second presence TTL), renews the presence of the open
 * connections on this instance, keeps their users online, and drops the chats of anyone who has left or been removed from
 * the group since they subscribed.
 */
@Configuration(proxyBeanMethods = false)
@EnableScheduling
public class ChatPresenceRefresher {

    private final ChatSessionRegistry sessions;
    private final ChatPresence presence;
    private final MembershipGuard membership;
    private final OnlineUsers onlineUsers;

    public ChatPresenceRefresher(
            ChatSessionRegistry sessions,
            ChatPresence presence,
            MembershipGuard membership,
            OnlineUsers onlineUsers
    ) {
        this.sessions = sessions;
        this.presence = presence;
        this.membership = membership;
        this.onlineUsers = onlineUsers;
    }

    @Scheduled(fixedDelayString = "${circleup.chat.presence.refresh-interval:PT20S}",
            initialDelayString = "${circleup.chat.presence.refresh-interval:PT20S}")
    public void refresh() {
        for (Connection connection : sessions.connections()) {
            if (!connection.isOpen()) {
                continue;
            }
            onlineUsers.seen(connection.userId());
            for (UUID groupId : connection.groups()) {
                refresh(connection, groupId);
            }
            for (UUID watchedGroupId : connection.watchedGroups()) {
                if (!connection.follows(watchedGroupId)) {
                    verifyWatchedMembership(connection, watchedGroupId);
                }
            }
        }
    }

    private void verifyWatchedMembership(Connection connection, UUID groupId) {
        try {
            membership.requireMember(groupId, connection.userId());
        } catch (ChatException ex) {
            if (ex.getReason() == ChatException.Reason.FORBIDDEN) {
                sessions.unwatch(connection, groupId);
            }
        }
    }

    private void refresh(Connection connection, UUID groupId) {
        try {
            membership.requireMember(groupId, connection.userId());
        } catch (ChatException ex) {
            if (ex.getReason() == ChatException.Reason.FORBIDDEN) {
                sessions.unsubscribe(connection, groupId);
                presence.leave(groupId, connection.userId(), connection.connectionId());
                sessions.send(connection, ChatWebSocketHandler.error(groupId, ex.getMessage()));
                return;
            }
            // Group Service is down: keep the member rather than cut everyone off.
        }
        presence.join(groupId, connection.userId(), connection.connectionId());
    }
}
