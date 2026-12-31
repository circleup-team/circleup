import type { NotificationDto } from './types.ts';

/**
 * The page a notification opens: the invite for an invite, the friends for a friend
 * request, the group's chat for a chat message, the personal chat for what
 * happened in one, else the group, or null.
 */
export function resolveNotificationTarget(
  item: Pick<NotificationDto, 'notificationType' | 'groupId' | 'data'>,
): string | null {
  if (item.notificationType === 'GROUP_INVITE' && typeof item.data?.inviteToken === 'string') {
    return `/invites/${encodeURIComponent(item.data.inviteToken)}`;
  }
  if (item.notificationType === 'FRIEND_REQUEST') return '/friends/requests';
  if (item.notificationType === 'FRIEND_ACCEPTED') return '/friends';
  const dataConversationId =
    typeof item.data?.conversationId === 'string' ? item.data.conversationId : null;
  const callScope = typeof item.data?.callScope === 'string' ? item.data.callScope : null;
  if (
    dataConversationId &&
    (callScope === 'DIRECT' || (item.notificationType === 'CHAT_MESSAGE' && !item.groupId))
  ) {
    return `/chats/${encodeURIComponent(dataConversationId)}`;
  }
  const dataGroupId = typeof item.data?.groupId === 'string' ? item.data.groupId : null;
  const groupId = item.groupId ?? dataGroupId;
  if (!groupId) return null;
  const groupPath = `/groups/${encodeURIComponent(groupId)}`;
  return item.notificationType === 'CHAT_MESSAGE' ? `${groupPath}/chat` : groupPath;
}
